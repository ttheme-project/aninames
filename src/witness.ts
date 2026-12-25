import type { Staged } from './build.ts'
import { type Copyrights, majorsOf } from './copyrights.ts'
import { open, qualifiers } from './text.ts'

const TAG = 'danbooru:'

const SHARED_NAMES = 3

const SHARED_PART = 1 / 3

export type Witness = 'posts' | 'list' | 'page' | 'name'

export interface Testimony {
  named: ReadonlyMap<Witness, ReadonlySet<string>>
  glimpsed: ReadonlySet<string>
  origin: string | undefined
}

export interface Verdict {
  backed: Witness[]
  denied: Witness[]
}

export function witnessesOf(staged: readonly Staged[], copyrights: Copyrights): (tags: readonly string[]) => Testimony {
  const series = new Map<string, string>()
  const listed = new Map<string, string[]>()
  const origins = new Map<string, string[]>()
  for (const { entry } of staged) {
    const tag = entry.id.slice(TAG.length)
    if (entry.family) {
      const { base, quals } = qualifiers(tag.replace(/_/g, ' '))
      series.set(tag, tag)
      if (quals.length > 0 && quals.every(open) && !series.has(base.replace(/ /g, '_'))) {
        series.set(base.replace(/ /g, '_'), tag)
      }
      for (const ref of entry.cast ?? []) {
        const character = ref.slice(TAG.length)
        const known = listed.get(character)
        if (known) known.push(tag)
        else listed.set(character, [tag])
      }
    } else if (entry.from) {
      origins.set(
        tag,
        entry.from.map((ref) => ref.slice(TAG.length)),
      )
    }
  }
  const qualified = (tag: string) =>
    qualifiers(tag.replace(/_/g, ' ')).quals.flatMap((qual) => {
      const owner = series.get(qual.replace(/ /g, '_'))
      return owner ? [owner] : []
    })
  return (tags) => {
    const drawn = tags.flatMap((tag) => copyrights.characters.get(tag) ?? [])
    const said: [Witness, string[]][] = [
      ['posts', drawn.flatMap(majorsOf)],
      ['list', tags.flatMap((tag) => listed.get(tag) ?? [])],
      ['page', tags.flatMap((tag) => origins.get(tag) ?? [])],
      ['name', tags.flatMap(qualified)],
    ]
    return {
      named: new Map(
        said.flatMap(([witness, names]) => (names.length > 0 ? [[witness, new Set(names)] as const] : [])),
      ),
      glimpsed: new Set(drawn.flatMap(({ works }) => works.map(([tag]) => tag))),
      origin: tags.flatMap((tag) => origins.get(tag)?.[0] ?? [])[0],
    }
  }
}

export function seriesOf({ named, glimpsed, origin }: Testimony): string[] {
  const [posts = [], list = [], name = []] = (['posts', 'list', 'name'] as const).map((witness) => [
    ...(named.get(witness) ?? []),
  ])
  if (posts.length > 0) return posts
  if (glimpsed.size > 0) return name
  const told = new Set([...list, ...name])
  return told.size > 0 ? [...told] : origin ? [origin] : []
}

export function verdictOf({ named, glimpsed }: Testimony, near: (tag: string) => boolean): Verdict {
  const backed: Witness[] = []
  const denied: Witness[] = []
  for (const [witness, tags] of named) {
    if ([...tags].some(near)) backed.push(witness)
    else if (witness !== 'posts' || ![...glimpsed].some(near)) denied.push(witness)
  }
  return { backed, denied }
}

export function isStranger({ backed, denied }: Verdict, whole: boolean, castKnown: boolean): boolean {
  if (backed.length > 0 || denied.length === 0) return false
  return !whole || castKnown || denied.length > 1 || denied.includes('name') || denied.includes('page')
}

export function sharedWorks(
  cast: readonly { tags: readonly string[]; works: ReadonlySet<string> }[],
): Map<string, Set<string>> {
  const members = new Map<string, ReadonlySet<string>[]>()
  for (const { tags, works } of cast) {
    for (const tag of tags) members.set(tag, [...(members.get(tag) ?? []), works])
  }
  const shared = new Map<string, Set<string>>()
  for (const [tag, all] of members) {
    const least = Math.max(SHARED_NAMES, SHARED_PART * all.length)
    const together = new Set(
      [...new Set(all.flatMap((works) => [...works]))].filter(
        (work) => all.filter((works) => works.has(work)).length >= least,
      ),
    )
    if (together.size > 0) shared.set(tag, together)
  }
  return shared
}
