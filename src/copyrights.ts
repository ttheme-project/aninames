import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Staged } from './build.ts'
import type { Ref } from './model.ts'
import { open, qualifiers } from './text.ts'

const FILE = join(import.meta.dirname, '..', 'data', 'copyrights.json.gz')

const TAG = 'danbooru:'

const SURE_POSTS = 5

const OWNED = 0.8

const MAJOR = 0.5

const LEAST_HOME = 0.25

const CONTAINED = 0.98

const CONFIDENCE = 1.96

const LEAST_OWNED = 3

export interface Drawn {
  posts: number
  works: readonly (readonly [tag: string, posts: number])[]
}

export interface Copyrights {
  characters: ReadonlyMap<string, Drawn>
  sizes: ReadonlyMap<string, number>
  within: ReadonlyMap<string, Drawn>
}

export const NO_COPYRIGHTS: Copyrights = { characters: new Map(), sizes: new Map(), within: new Map() }

const drawnIn = (counts: Record<string, [number, [string, number][]]>) =>
  new Map(Object.entries(counts).map(([tag, [posts, works]]) => [tag, { posts, works }]))

export async function readCopyrights(path = FILE): Promise<Copyrights> {
  const raw = gunzipSync(new Uint8Array(await Bun.file(path).arrayBuffer()))
  const { characters, copyrights, within } = JSON.parse(new TextDecoder().decode(raw)) as {
    characters: Record<string, [number, [string, number][]]>
    copyrights: Record<string, number>
    within: Record<string, [number, [string, number][]]>
  }
  return { characters: drawnIn(characters), sizes: new Map(Object.entries(copyrights)), within: drawnIn(within) }
}

function newNames(staged: readonly Staged[]): Map<Ref, Ref> {
  return new Map(
    staged.flatMap(({ entry }) => (entry.family ? (entry.refs ?? []).map((old) => [old, entry.id] as const) : [])),
  )
}

export function upToDate(staged: readonly Staged[]): Staged[] {
  const names = newNames(staged)
  const now = (tag: Ref) => names.get(tag) ?? tag
  return staged.map((s) => {
    const { id, kind, family, nature, refs = [], home } = s.entry
    const works = kind === 'work' && !family && refs.some((tag) => names.has(tag))
    if (!nature && !home && !works) return s
    return {
      ...s,
      entry: {
        ...s.entry,
        ...(nature ? { id: now(id) } : {}),
        ...(home ? { home: now(`${TAG}${home}`).slice(TAG.length) } : {}),
        ...(works ? { refs: [...new Set(refs.map(now))] } : {}),
      },
    }
  })
}

export function renamed(copyrights: Copyrights, staged: readonly Staged[]): Copyrights {
  const names = newNames(staged)
  const now = (tag: string) => (names.get(`${TAG}${tag}`) ?? `${TAG}${tag}`).slice(TAG.length)
  const summed = (counts: Iterable<readonly [tag: string, count: number]>, most = Number.POSITIVE_INFINITY) => {
    const sums = new Map<string, number>()
    for (const [tag, count] of counts) sums.set(now(tag), Math.min(most, (sums.get(now(tag)) ?? 0) + count))
    return sums
  }
  const moved = (posts: number, works: Drawn['works']): Drawn => ({ posts, works: [...summed(works, posts)] })
  const within = new Map<string, Drawn>()
  for (const [tag, { posts, works }] of copyrights.within) {
    const known = within.get(now(tag)) ?? { posts: 0, works: [] }
    within.set(now(tag), moved(known.posts + posts, [...known.works, ...works]))
  }
  return {
    characters: new Map([...copyrights.characters].map(([tag, { posts, works }]) => [tag, moved(posts, works)])),
    sizes: summed(copyrights.sizes),
    within,
  }
}

export function drawnOf(tags: Iterable<string>, copyrights: Copyrights): Drawn | undefined {
  for (const tag of tags) {
    const drawn = copyrights.characters.get(tag)
    if (drawn) return drawn
  }
  return undefined
}

export function surely(count: number, posts: number, share: number): boolean {
  if (posts <= 0) return false
  const p = count / posts
  const z = CONFIDENCE
  const low =
    (p + (z * z) / (2 * posts) - z * Math.sqrt((p * (1 - p)) / posts + (z * z) / (4 * posts * posts))) /
    (1 + (z * z) / posts)
  return low >= share
}

export function drawnAlso(drawn: Drawn, share: number): string[] {
  return drawn.works.flatMap(([tag, count]) => (surely(count, drawn.posts, share) ? [tag] : []))
}

export function majorsOf(drawn: Drawn): string[] {
  return drawnAlso(drawn, MAJOR)
}

export function shareOf(drawn: Drawn, tag: string, sizes: ReadonlyMap<string, number>): number {
  const size = sizes.get(tag)
  const count = drawn.works.find(([work]) => work === tag)?.[1] ?? 0
  return size ? Math.min(1, count / size) : 0
}

export function closestWork(
  drawn: Drawn,
  sizes: ReadonlyMap<string, number>,
  lineOf?: (tag: string) => readonly string[],
): string | undefined {
  const majors = new Set(majorsOf(drawn))
  if (majors.size === 0) return undefined
  const cosine = (tag: string, count: number) => count / Math.sqrt(drawn.posts * Math.max(sizes.get(tag) ?? 0, count))
  return drawn.works
    .filter(([, count]) => count >= LEAST_HOME * drawn.posts)
    .filter(([tag]) => !lineOf || majors.has(tag) || lineOf(tag).some((up) => majors.has(up)))
    .sort(([a, x], [b, y]) => cosine(b, y) - cosine(a, x) || (a < b ? -1 : a > b ? 1 : 0))[0]?.[0]
}

export function ownersOf(drawn: Drawn, home?: string): string[] {
  return drawn.works.flatMap(([tag, count]) => (tag !== home && surely(count, drawn.posts, OWNED) ? [tag] : []))
}

export function containersOf(tag: string, copyrights: Copyrights, share = CONTAINED): string[] {
  const held = copyrights.within.get(tag)
  return held ? held.works.flatMap(([up, count]) => (surely(count, held.posts, share) ? [up] : [])) : []
}

export function qualifierOwners(tags: Iterable<string>, copyrights: Copyrights): (tag: string) => string | undefined {
  const named = new Map<string, string>()
  const parts = [...tags].map((tag) => ({ tag, ...qualifiers(tag.replace(/_/g, ' ')) }))
  for (const { tag, base, quals } of parts) {
    if (quals.every(open) && (quals.length === 0 || !named.has(base))) named.set(base, tag)
  }
  const bases = new Map(parts.map(({ tag, base }) => [tag, base]))
  const holding = (tag: string, qual: string) => {
    const drawn = copyrights.characters.get(qual.replace(/ /g, '_'))
    const home = drawn && closestWork(drawn, copyrights.sizes)
    return containersOf(tag, copyrights).find((up) => up === home || bases.get(up) === qual)
  }
  const owned = new Map(
    parts.flatMap(({ tag, quals: [qual, ...more] }) => {
      const owner = qual && more.length === 0 ? (named.get(qual) ?? holding(tag, qual)) : undefined
      return owner && owner !== tag ? [[tag, owner] as const] : []
    }),
  )
  return (tag) => owned.get(tag)
}

export function ownedBy(tags: readonly string[], copyrights: Copyrights): Map<string, string> {
  const ownerOf = qualifierOwners(tags, copyrights)
  const pairs = tags.flatMap((tag) => {
    const owner = ownerOf(tag)
    return owner ? [{ tag, owner, held: containersOf(tag, copyrights, OWNED).includes(owner) }] : []
  })
  const counted = pairs.filter(({ tag }) => copyrights.within.has(tag))
  const usual = (owner: string) => {
    const all = counted.filter((pair) => pair.owner === owner)
    return all.length >= LEAST_OWNED && all.filter(({ held }) => held).length >= OWNED * all.length
  }
  return new Map(
    pairs.flatMap(({ tag, owner, held }) =>
      held || (!copyrights.within.has(tag) && usual(owner)) ? [[tag, owner] as const] : [],
    ),
  )
}

export function apart(a: Drawn, b: Drawn): boolean {
  if (a.posts < SURE_POSTS || b.posts < SURE_POSTS) return false
  const works = new Set(a.works.map(([tag]) => tag))
  return !b.works.some(([tag]) => works.has(tag))
}
