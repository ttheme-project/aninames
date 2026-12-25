import { isKnown, type Person, seatOf, soundsOf, spellingsOf } from './alone.ts'
import type { Staged } from './build.ts'
import {
  apart,
  type Copyrights,
  type Drawn,
  drawnAlso,
  majorsOf,
  NO_COPYRIGHTS,
  ownersOf,
  shareOf,
} from './copyrights.ts'
import {
  attachByTitleStart,
  closure,
  type Family,
  LEAST_LETTERS,
  LEAST_WITHIN,
  partsHeld,
  settleFamilies,
  type WorkGraph,
  workGraph,
  workless,
  workNames,
  worksBelow,
  worksMeant,
  worksUnder,
} from './families.ts'
import { namedAlike, tiesOf } from './graph.ts'
import { foldHan } from './han.ts'
import { byText, outward } from './lineage.ts'
import type { Entry, Kind, Name } from './model.ts'
import { flat, foldLatin, hasKanji, japanese, latinKey, open, qualifiers, titleKey } from './text.ts'
import { node, Union } from './union.ts'
import { isStranger, seriesOf, sharedWorks, type Verdict, verdictOf, type Witness, witnessesOf } from './witness.ts'

export const BANGUMI = 'bangumi'

const ANIME_TYPES = new Set(['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL', 'UNKNOWN'])

export const MEDIUM_ORDER = ['anime', 'vn', 'game', 'manga', 'novel'] as const

export type Medium = (typeof MEDIUM_ORDER)[number]

const MATCHED_AS: Partial<Record<Medium, Medium>> = { vn: 'game' }

const QUALIFIED_WORKS = 3

const HOPS = 2

const DOMINANT = 10

const LEARNED_VOTES = 2

const LEARNED_SHARE = 0.1

const KIN_LEVEL = 2

const FULL: ReadonlySet<number> = new Set([2, 4])

const LATIN_TITLE = 4

const ALSO_DRAWN = 0.1

const PART_WORKS = 40

const LEAST_CAST = 3

const STORE = 'steam:'

const SERIES = /\s*(?:シリーズ|系列|시리즈|series)$/iu

export const REASONS = {
  work: ['no-title', 'title-absent', 'year-off', 'ambiguous', 'sibling', 'split', 'unvouched', 'refused'],
  character: [
    'no-key',
    'work-absent',
    'name-absent',
    'out-of-scope',
    'filtered',
    'ambiguous',
    'apart',
    'stranger',
    'refused',
  ],
} as const

export type Reason = (typeof REASONS)[Kind][number]

export class Trace {
  readonly reasons = new Map<string, Reason>()
  readonly details = new Map<string, string[]>()
  readonly roots = new Map<string, string>()
  readonly watch: readonly string[]
  private readonly watched = new Set<string>()

  constructor(watch: readonly string[] = []) {
    this.watch = watch
  }

  follow(union: Union): void {
    for (const key of this.watch) {
      if (!union.has(key)) continue
      const root = union.find(key)
      this.roots.set(key, root)
      this.watched.add(root)
    }
  }

  watching(root: string): boolean {
    return this.watched.has(root)
  }

  tell(root: string, line: string): void {
    const lines = this.details.get(root) ?? []
    lines.push(line)
    this.details.set(root, lines)
  }
}

interface Titled {
  key: string
  found: number
  rivals: number
  any: number
  vouched: boolean
}

function workMiss(seen: readonly Titled[]): Reason {
  if (seen.some((each) => each.found === 1 && each.rivals > 0)) return 'sibling'
  if (seen.some((each) => each.found > 1)) return 'ambiguous'
  if (seen.some((each) => each.found === 1)) return 'unvouched'
  if (seen.some((each) => each.any > 0)) return 'year-off'
  return 'title-absent'
}

export function mediaOf(staged: Staged): Medium[] {
  const { entry, source } = staged
  const out: Medium[] = []
  if (source === 'aod' || source === 'anidb' || source === 'anissia') out.push('anime')
  if (source === 'vndb' && entry.id.startsWith('vndb:v')) out.push('vn')
  if (source === BANGUMI) {
    if (entry.type === 'GAME') out.push('game')
    else if (entry.type === 'MANGA') out.push('manga')
    else if (entry.type === 'LIGHT_NOVEL') out.push('novel')
    else if (entry.type && ANIME_TYPES.has(entry.type)) out.push('anime')
  }
  for (const ref of [entry.id, ...(entry.refs ?? [])]) {
    const [ns = '', id = ''] = ref.split(/:(.*)/s)
    if (id.startsWith('manga/')) out.push('manga')
    else if (['mal', 'anilist', 'anidb', 'kitsu', 'ann'].includes(ns)) out.push('anime')
    else if (ns === 'vndb' && id.startsWith('v')) out.push('vn')
    else if (ns === 'igdb' || ns === 'steam') out.push('game')
  }
  return out
}

export function workTitles(union: Union, staged: Staged[]): Map<string, Set<string>> {
  const titles = new Map<string, Set<string>>()
  for (const s of staged) {
    if (s.entry.attach || s.entry.kind !== 'work') continue
    const at = node('work', s.entry.id)
    if (!union.anchored(at)) continue
    const root = union.find(at)
    for (const name of s.entry.names) {
      if (japanese(name.text)) continue
      const key = titleKey(name.text)
      if (key.length < 3) continue
      const roots = titles.get(key) ?? new Set<string>()
      roots.add(root)
      titles.set(key, roots)
    }
  }
  return titles
}

export interface CharacterKey {
  key: string
  level: number
}

export function characterKey(text: string): CharacterKey | undefined {
  const base = qualifiers(text).base
  if (japanese(base)) {
    const key = foldHan(flat(base))
    const length = [...key].length
    if (length < 2) return undefined
    const named = (hasKanji(base) && length >= 3) || /[\s・·=＝]/u.test(base)
    return { key: `ja|${key}`, level: named ? 4 : length >= 5 ? 3 : length >= 3 ? 1 : 0 }
  }
  const code = latinKey(base)
  if (/^[a-z0-9 ]+$/.test(code) && /\d/.test(code) && /[a-z]/.test(code) && code.replace(/ /g, '').length >= 3)
    return { key: `latin|${code}`, level: 0 }
  if (!/^[\p{Script=Latin}\s.'’-]+$/u.test(base.normalize('NFKD').replace(/\p{M}/gu, ''))) return undefined
  const tokens = latinKey(base)
    .split(' ')
    .filter((token) => token.length >= 2)
  if (tokens.length > 0 && tokens.join('').length >= 3) {
    return { key: `latin|${tokens.join(' ')}`, level: tokens.length < 2 ? 0 : 2 }
  }
  const joined = flat(base)
  return !/\s/.test(base) && /^[a-z]{3,}$/.test(joined) ? { key: `latin|${joined}`, level: 0 } : undefined
}

function titleOf(text: string, medium: Medium): string | undefined {
  const base = qualifiers(text).base
  if (!japanese(base)) return undefined
  const key = foldHan(flat(base))
  return [...key].length >= 2 ? `${medium}|${key}` : undefined
}

function latinTitleOf(text: string, medium: Medium): string | undefined {
  const base = qualifiers(text).base
  if (japanese(base)) return undefined
  const key = foldLatin(base.normalize('NFKC')).replace(/[^\p{L}\p{N}]/gu, '')
  return /^[a-z0-9]{4,}$/.test(key) && /[a-z]/.test(key) ? `${medium}|latin|${key}` : undefined
}

function telling(name: string): boolean {
  return [...name].length >= (japanese(name) ? LEAST_WITHIN : LEAST_LETTERS)
}

function coded(key: string): boolean {
  return key.startsWith('latin|') && /\d/.test(key)
}

function close(a: ReadonlySet<number> | undefined, b: ReadonlySet<number> | undefined): boolean {
  if (!a?.size || !b?.size) return true
  return [...a].some((x) => [...b].some((y) => Math.abs(x - y) <= 1))
}

function remember(map: Map<string, Set<string>>, key: string, value: string): void {
  const set = map.get(key) ?? new Set<string>()
  set.add(value)
  map.set(key, set)
}

const byKey = <T>([a]: [string, T], [b]: [string, T]) => (a < b ? -1 : a > b ? 1 : 0)

function attachWorks(union: Union, staged: Staged[], trace?: Trace): number {
  const years = new Map<string, Set<number>>()
  const spine = new Map<string, Set<string>>()
  const official = new Map<string, Set<string>>()
  const bySource = new Map<string, Map<string, Set<string>>>()
  const keysOf = new Map<string, Map<string, string>>()
  const own = new Set<string>()
  const franchises = new Set(staged.flatMap(({ entry }) => (entry.nature === 'franchise' ? [entry.id] : [])))
  for (const s of staged) {
    const { entry } = s
    if (entry.attach || entry.kind !== 'work' || entry.refs?.some((tag) => franchises.has(tag))) continue
    const root = union.find(node('work', entry.id))
    if (s.source !== BANGUMI && !union.anchored(root)) own.add(root)
    if (entry.year) {
      const set = years.get(root) ?? new Set<number>()
      set.add(entry.year)
      years.set(root, set)
    }
    const found = mediaOf(s)[0]
    if (!found) continue
    const medium = MATCHED_AS[found] ?? found
    for (const name of entry.names) {
      if (name.kind === 'reading' || name.kind === 'short') continue
      const titled = s.source === BANGUMI || (s.source === 'vndb' && name.kind !== 'synonym')
      const latin = medium === 'game' && titled ? latinTitleOf(name.text, medium) : undefined
      for (const key of [titleOf(name.text, medium), latin]) {
        if (!key) continue
        if (s.source === BANGUMI) {
          remember(spine, key, root)
          if (key === latin && name.kind !== 'synonym') remember(official, key, root)
          continue
        }
        const holders = bySource.get(s.source) ?? new Map<string, Set<string>>()
        remember(holders, key, root)
        bySource.set(s.source, holders)
        if (!union.anchored(root)) {
          const keys = keysOf.get(root) ?? new Map<string, string>()
          keys.set(key, s.source)
          keysOf.set(root, keys)
        }
      }
    }
  }
  let attached = 0
  for (const [root, keys] of [...keysOf].sort(byKey)) {
    let met = false
    const seen: Titled[] = []
    const targetsOf = (latin: boolean) => {
      const targets = new Set<string>()
      const near = (other: string) =>
        (!latin || Boolean(years.get(root)?.size)) && close(years.get(root), years.get(other))
      for (const [key, source] of keys) {
        if (key.includes('|latin|') !== latin) continue
        const rivals = [...(bySource.get(source)?.get(key) ?? [])].filter((other) => other !== root && near(other))
        const found = [...(spine.get(key) ?? [])].filter(near)
        if (found.length > 0) met = true
        const only = found.length === 1 ? found[0] : undefined
        const vouched = Boolean(only && (!latin || years.get(only)?.size || official.get(key)?.has(only)))
        seen.push({ key, found: found.length, rivals: rivals.length, any: spine.get(key)?.size ?? 0, vouched })
        if (only && vouched && rivals.length === 0) targets.add(only)
      }
      return targets
    }
    const japaneseTargets = targetsOf(false)
    const targets = japaneseTargets.size > 0 || met ? japaneseTargets : targetsOf(true)
    const [target] = targets
    if (targets.size === 1 && target && union.union(target, root)) attached++
    else trace?.reasons.set(root, targets.size > 1 ? 'split' : targets.size === 1 ? 'refused' : workMiss(seen))
    if (trace?.watching(root)) {
      for (const each of seen) {
        const unvouched = each.found === 1 && !each.vouched ? ', and no year or official title vouches for it' : ''
        trace.tell(
          root,
          `title ${each.key} (${each.key.includes('|latin|') ? 'Latin' : 'Japanese'}): ${each.found} of the ${each.any} Bangumi works with it are of that year; ${each.rivals} other entries of its source have it${unvouched}`,
        )
      }
    }
  }
  if (trace) for (const root of own) if (!keysOf.has(root)) trace.reasons.set(root, 'no-title')
  return attached
}

interface Pending {
  keys: Map<string, number>
  scope: Set<string>
  wide: Set<string>
  known: boolean
  drawn: boolean
  plain: boolean
  copyrights: Drawn[]
  named: Set<string>
  tags: string[]
  posts: number
}

const DANBOORU = 'danbooru:'

function attachCharacters(
  union: Union,
  staged: Staged[],
  graph: WorkGraph,
  copyrights: Copyrights,
  trace?: Trace,
): number {
  const { titles, families } = graph
  const meant = worksMeant(union, staged, graph)
  const workOf = (ref: string) => {
    const key = node('work', ref)
    return union.has(key) && union.anchored(key) ? union.find(key) : undefined
  }
  const neighbours = new Map<string, Set<string>>()
  for (const s of staged) {
    if (s.source !== BANGUMI || s.entry.kind !== 'work' || s.entry.attach) continue
    const at = union.find(node('work', s.entry.id))
    for (const ref of [...tiesOf(s.entry), ...(s.entry.near ?? [])]) {
      const there = workOf(ref)
      if (!there || there === at) continue
      remember(neighbours, at, there)
      remember(neighbours, there, at)
    }
  }
  const reach = new Map<string, Set<string>>()
  const familyOf = (work: string) => {
    let found = reach.get(work)
    if (found) return found
    found = new Set([work])
    let frontier = [work]
    for (let hop = 0; hop < HOPS; hop++) {
      const next: string[] = []
      for (const at of frontier)
        for (const other of neighbours.get(at) ?? [])
          if (!found.has(other)) {
            found.add(other)
            next.push(other)
          }
      frontier = next
    }
    reach.set(work, found)
    return found
  }
  const together = (groups: ReadonlySet<string>[]) => {
    const [first, ...rest] = groups
    if (!first) return false
    const joined = new Set<string>()
    for (const work of first) for (const at of familyOf(work)) joined.add(at)
    const left = [...rest]
    for (let grew = true; grew && left.length > 0; ) {
      grew = false
      for (let at = left.length - 1; at >= 0; at--) {
        const group = left[at] as ReadonlySet<string>
        if (![...group].some((work) => joined.has(work))) continue
        for (const work of group) for (const other of familyOf(work)) joined.add(other)
        left.splice(at, 1)
        grew = true
      }
    }
    return left.length === 0
  }
  const holders = new Map<string, Set<string>>()
  const primary = new Map<string, Set<string>>()
  const bare = new Map<string, Set<string>>()
  const appears = new Map<string, Set<string>>()
  const ranks = new Map<string, number>()
  for (const s of staged) {
    if (s.source !== BANGUMI || s.entry.kind !== 'character' || s.entry.attach) continue
    const root = union.find(node('character', s.entry.id))
    ranks.set(root, Math.max(ranks.get(root) ?? 0, s.entry.rank ?? 0))
    for (const work of s.entry.works ?? []) {
      const there = workOf(work)
      if (there) remember(appears, root, there)
    }
    for (const name of s.entry.names) {
      if (name.kind === 'reading') continue
      const found = characterKey(name.text)
      if (!found) continue
      remember(holders, found.key, root)
      if (name.kind !== 'main' && name.kind !== 'official') continue
      remember(primary, found.key, root)
      if (qualifiers(name.text).quals.length === 0) remember(bare, found.key, root)
    }
  }
  const ranked = (named: Iterable<string>) =>
    [...named].sort((a, b) => (ranks.get(b) ?? 0) - (ranks.get(a) ?? 0) || (a < b ? -1 : 1))
  const chosen = (key: string, level: number, named: readonly string[], scoped: boolean, dominance: boolean) => {
    if (named.length === 1) return named[0]
    const main = scoped ? named.filter((at) => primary.get(key)?.has(at)) : []
    if (main.length === 1) return main[0]
    if (main.length > 1 && level >= KIN_LEVEL) {
      const plain = main.filter((at) => bare.get(key)?.has(at))
      return ranked(plain.length > 0 ? plain : main)[0]
    }
    const [first, second] = ranked(named)
    if (together(named.map((at) => appears.get(at) ?? new Set<string>()))) return first
    const lead = ranks.get(first ?? '') ?? 0
    return dominance && lead >= DOMINANT && lead >= DOMINANT * (ranks.get(second ?? '') ?? 0) ? first : undefined
  }
  const pending = new Map<string, Pending>()
  const held = new Map<string, Drawn[]>()
  const hold = (at: string, drawn: readonly Drawn[]) => held.set(at, [...(held.get(at) ?? []), ...drawn])
  const drawnBy = (entry: Entry) =>
    [entry.id, ...(entry.refs ?? [])].flatMap((ref) => {
      const drawn = ref.startsWith(DANBOORU) ? copyrights.characters.get(ref.slice(DANBOORU.length)) : undefined
      return drawn ? [drawn] : []
    })
  const keysOfEntry = (entry: Entry) =>
    entry.names.flatMap((name) => {
      if (name.kind === 'reading' || name.kind === 'short' || name.lang?.startsWith('zh')) return []
      const key = characterKey(name.text)
      return key ? [{ ...key, main: name.kind === 'main' }] : []
    })
  const tagKeys = new Map<string, Set<string>>()
  for (const s of staged) {
    const { entry } = s
    if (s.source === BANGUMI || entry.kind !== 'character' || entry.attach) continue
    if (s.source === 'danbooru') {
      const keys = new Set(keysOfEntry(entry).map(({ key }) => key))
      for (const ref of [entry.id, ...(entry.refs ?? [])]) if (ref.startsWith(DANBOORU)) tagKeys.set(ref, keys)
    }
    const root = union.find(node('character', entry.id))
    if (union.anchored(root)) {
      if (s.source === 'danbooru') hold(root, drawnBy(entry))
      continue
    }
    const found = pending.get(root) ?? {
      keys: new Map<string, number>(),
      scope: new Set<string>(),
      wide: new Set<string>(),
      known: false,
      drawn: false,
      plain: false,
      copyrights: [],
      named: new Set<string>(),
      tags: [],
      posts: 0,
    }
    pending.set(root, found)
    const widen = (work: string) => {
      for (const at of familyOf(work)) found.scope.add(at)
    }
    for (const work of entry.works ?? []) {
      found.known = true
      const there = workOf(work)
      if (there) widen(there)
      else for (const at of meant(work)) found.wide.add(at)
    }
    if (s.source === 'danbooru') {
      found.drawn = true
      found.tags.push(entry.id.slice(DANBOORU.length))
      found.posts = Math.max(found.posts, entry.rank ?? 0)
      found.copyrights.push(...drawnBy(entry))
      found.plain ||= qualifiers(entry.id.slice('danbooru:'.length).replace(/_/g, ' ')).quals.length === 0
      for (const tag of [entry.id, ...(entry.refs ?? [])]) {
        if (!tag.startsWith('danbooru:')) continue
        const quals = qualifiers(tag.slice('danbooru:'.length).replace(/_/g, ' ')).quals
        const works = quals.length === 1 ? [...(titles.get(titleKey(quals[0] ?? '')) ?? [])] : []
        if (works.length <= QUALIFIED_WORKS || together(works.map((work) => new Set([work])))) {
          for (const work of works) widen(work)
        }
      }
    }
    for (const { key, level, main } of keysOfEntry(entry)) {
      if (level > (found.keys.get(key) ?? -1)) found.keys.set(key, level)
      if (s.source === 'danbooru' && main) found.named.add(key)
    }
  }
  let attached = 0
  let separate = 0
  const postsOf = (found: Pending) => Math.max(0, ...found.copyrights.map((drawn) => drawn.posts))
  const inOrder = [...pending].sort((a, b) => postsOf(b[1]) - postsOf(a[1]) || b[1].posts - a[1].posts || byKey(a, b))
  const appearing = (at: string) => appears.get(at) ?? new Set<string>()
  const kinOf = (key: string, target: string) => {
    const mains = primary.get(key)
    const alike = mains?.has(target) ? mains : (holders.get(key) ?? new Set<string>())
    return ranked([...alike].filter((at) => together([appearing(at), appearing(target)])))[0] ?? target
  }
  const pick = (
    { keys, plain, named: mains }: Pending,
    scoped: boolean,
    within: (work: string) => boolean,
  ): string | null | undefined => {
    const levels = new Map<number, Map<string, string[]>>()
    for (const [key, level] of keys) {
      if (level >= KIN_LEVEL && [...mains].some((main) => nestedIn(main, key) && !holders.has(main))) continue
      const named = [...(holders.get(key) ?? [])].filter((at) => !scoped || [...appearing(at)].some(within))
      if (named.length === 0) continue
      const found = levels.get(level) ?? new Map<string, string[]>()
      levels.set(level, found)
      const target = chosen(key, level, named, scoped, plain && !scoped && level >= KIN_LEVEL)
      if (target === undefined) continue
      const kin = scoped && level >= KIN_LEVEL ? kinOf(key, target) : target
      found.set(kin, [...(found.get(kin) ?? []), key])
    }
    if (levels.size === 0) return null
    const top = [...levels].sort((a, b) => b[0] - a[0])[0]?.[1] ?? new Map<string, string[]>()
    const targets = [...top.keys()]
    if (targets.length > 1 && !together(targets.map(appearing))) return undefined
    const narrower = (key: string, at: string) =>
      targets.some((other) => other !== at && top.get(other)?.some((long) => nestedIn(long, key)))
    return ranked(targets.filter((at) => top.get(at)?.some((key) => !narrower(key, at))))[0]
  }
  const place = (root: string, found: Pending, target: string | null | undefined, miss?: () => Reason) => {
    if (!target) {
      if (trace && miss) trace.reasons.set(root, miss())
      return
    }
    if (found.copyrights.some((a) => (held.get(target) ?? []).some((b) => apart(a, b)))) {
      separate++
      trace?.reasons.set(root, 'apart')
      return
    }
    if (union.union(target, root)) {
      attached++
      hold(target, found.copyrights)
    } else trace?.reasons.set(root, 'refused')
  }
  const direct = new Map<string, Set<string>>()
  const reached = new Map<string, Set<string>>()
  const worksOf = (tag: string) => {
    let found = direct.get(tag)
    if (!found) {
      found = new Set(families.get(`${DANBOORU}${tag}`)?.works ?? [])
      direct.set(tag, found)
    }
    return found
  }
  const reachOf = (tag: string) => {
    let found = reached.get(tag)
    if (!found) {
      found = worksUnder(graph, `${DANBOORU}${tag}`)
      reached.set(tag, found)
    }
    return found
  }
  const inAny = (sets: readonly ReadonlySet<string>[]) => (work: string) => sets.some((set) => set.has(work))
  const testify = witnessesOf(staged, copyrights)
  const majors = (found: Pending) => {
    const all = seriesOf(testify(found.tags))
    const broad = new Set(all.flatMap((tag) => outward(graph.above, tag)))
    return all.filter((tag) => !broad.has(tag))
  }
  const guessed = (tag: string, tags: readonly string[]): string[] => {
    const parts = /^(.+?)((?:_\([^)]*\))+)$/.exec(tag)
    if (!parts) return []
    const quals = (parts[2] ?? '').match(/_\([^)]*\)/g) ?? []
    if (quals.length >= 2) return [quals.slice(1).join(''), quals.at(-1) ?? ''].map((rest) => `${parts[1]}${rest}`)
    const base = parts[1] ?? ''
    const drawn = copyrights.characters.get(base)
    return drawn && majorsOf(drawn).some((at) => tags.includes(at)) ? [base] : []
  }
  const anchorIn = (bases: readonly string[]) => {
    const base = bases.find((each) => {
      const key = node('character', `${DANBOORU}${each}`)
      return union.has(key) && union.anchored(key)
    })
    return base === undefined ? undefined : { base, target: union.find(node('character', `${DANBOORU}${base}`)) }
  }
  const beyond = ({ keys }: Pending, base: string) => {
    const known = tagKeys.get(`${DANBOORU}${base}`)
    return new Map([...keys].filter(([key]) => !known?.has(key)))
  }
  const formOf = (found: Pending, tags: readonly string[]): string | undefined => {
    const plain = (tag: string) => flat(qualifiers(tag).base)
    const bases = found.tags.flatMap((tag) => {
      const up = outward(graph.forms, tag)
      return [...up.filter((base) => plain(base) === plain(tag)), ...up.filter((base) => plain(base) !== plain(tag))]
    })
    const form = anchorIn(bases)
    if (!form) return undefined
    const speaks = ([key, level]: readonly [string, number]) => (FULL.has(level) ? holders : primary).get(key)
    const own = [...beyond(found, form.base)].filter((name) => speaks(name))
    const calledIn = (works: readonly ReadonlySet<string>[], least: number) => {
      const names = own.filter(([, level]) => level >= least)
      const named = names.length > 0 ? pick({ ...found, keys: new Map(names) }, true, inAny(works)) : undefined
      return named && names.some((name) => speaks(name)?.has(named)) ? named : undefined
    }
    const family = [...appearing(form.target)].map(familyOf)
    const wide = [...outward(graph.above, ...tags).map(reachOf), ...family]
    const named = calledIn(tags.length > 0 ? tags.map(reachOf) : family, 0) ?? calledIn(wide, KIN_LEVEL)
    if (named) return named
    const drawn = copyrights.characters.get(form.base)
    const elsewhere = drawn && tags.length > 0 && !majorsOf(drawn).some((tag) => tags.includes(tag))
    return (elsewhere ? pick(found, true, inAny(tags.map(worksOf))) : undefined) ?? form.target
  }
  const inherited = (found: Pending, tags: readonly string[]): string | null | undefined => {
    const plain = anchorIn(found.tags.flatMap((tag) => guessed(tag, tags)))
    if (!plain) return null
    const keys = beyond(found, plain.base)
    const own = keys.size > 0 ? pick({ ...found, keys }, true, inAny(tags.map(reachOf))) : null
    return own === null ? plain.target : own
  }
  type Step = [step: string, target: string | null | undefined]
  const characterMiss = (found: Pending, steps: readonly Step[], tags: readonly string[]): Reason => {
    if (found.keys.size === 0) return 'no-key'
    if (steps.some(([, target]) => target === undefined)) return 'ambiguous'
    if (![...found.keys.keys()].some((key) => holders.has(key))) {
      return found.scope.size > 0 || tags.some((tag) => reachOf(tag).size > 0) ? 'name-absent' : 'work-absent'
    }
    return steps.some(([step]) => step === 'bangumi-wide') ? 'filtered' : 'out-of-scope'
  }
  const describe = (root: string, found: Pending, steps: readonly Step[], tags: readonly string[]) => {
    if (!trace?.watching(root)) return
    for (const [key, level] of found.keys) {
      const named = [...(holders.get(key) ?? [])]
      const some = named.length > 0 ? `: ${named.slice(0, 5).join(' ')}${named.length > 5 ? ' …' : ''}` : ''
      trace.tell(root, `name ${key} (level ${level}): ${named.length} Bangumi characters${some}`)
    }
    trace.tell(
      root,
      `reach: ${found.scope.size} works by its own works and qualifiers; copyrights ${tags.join(' ') || 'none'}`,
    )
    for (const [step, target] of steps) {
      trace.tell(root, `${step}: ${target === null ? 'no name in reach' : (target ?? 'several candidates')}`)
    }
  }
  const people = new Map<string, Set<string>>()
  for (const [person, works] of appears) for (const work of works) remember(people, work, person)
  const wides = new Map<string, Set<string>>()
  const wideOf = (tags: readonly string[]) => {
    const key = tags.join(' ')
    const known = wides.get(key)
    if (known) return known
    const wide = [...tags, ...outward(graph.above, ...tags)].reduce(
      (all, tag) => all.union(reachOf(tag)),
      new Set<string>(),
    )
    wides.set(key, wide)
    return wide
  }
  const ofSeries = [...families.keys()].reduce(
    (all, id) => all.union(reachOf(id.slice(DANBOORU.length))),
    new Set<string>(),
  )
  const castKnown = (tag: string) =>
    new Set([...wideOf([tag])].flatMap((work) => [...(people.get(work) ?? [])])).size >= LEAST_CAST
  const called = new Map(
    staged.flatMap(({ entry }) =>
      entry.family
        ? [[entry.id.slice(DANBOORU.length), (entry.link ?? []).map((text) => flat(text)).filter(telling)] as const]
        : [],
    ),
  )
  const titled = (works: ReadonlySet<string>, names: readonly string[]) =>
    names.length > 0 &&
    [...works].some((work) =>
      [...(graph.spoken.get(work) ?? [])].some((title) => names.some((name) => title.includes(name))),
    )
  const judged = (found: Pending, target: string) => {
    const works = appearing(target)
    const placed = !works.isDisjointFrom(ofSeries)
    const testimony = testify(found.tags)
    const heard = [...testimony.named].flatMap(([witness, tags]) => {
      const speaking = [...tags].filter((tag) => placed || wideOf([tag]).size > 0)
      return speaking.length > 0 ? [[witness, new Set(speaking)] as const] : []
    })
    return verdictOf({ ...testimony, named: new Map(heard) }, (tag) => {
      const line = [tag, ...outward(graph.above, tag)]
      return !wideOf([tag]).isDisjointFrom(works) || line.some((each) => titled(works, called.get(each) ?? []))
    })
  }
  const ownTitle = (found: Pending, target: string) =>
    titled(
      appearing(target),
      [...found.keys].flatMap(([key, level]) => {
        const name = key.slice(key.indexOf('|') + 1).replaceAll(' ', '')
        return level > 0 && holders.get(key)?.has(target) && telling(name) ? [name] : []
      }),
    )
  const wholly = (found: Pending, target: string) =>
    [...found.keys].some(([key, level]) => FULL.has(level) && holders.get(key)?.has(target))
  const doubted: { root: string; found: Pending; target: string; tags: string[]; whole: boolean; verdict: Verdict }[] =
    []
  for (const [root, found] of inOrder) {
    if (union.anchored(root)) continue
    const steps: Step[] = []
    const tried = (step: string, target: string | null | undefined) => {
      steps.push([step, target])
      return target
    }
    const tags = majors(found)
    const form = formOf(found, tags)
    const parent = form ?? inherited(found, tags)
    if (parent !== null) {
      place(root, found, tried(form ? 'form of' : 'base tag', parent), () => 'ambiguous')
      describe(root, found, steps, tags)
      continue
    }
    let target = tags.length > 0 ? tried('copyright', pick(found, true, inAny(tags.map(worksOf)))) : null
    if (target === null && found.scope.size > 0) {
      target = tried(
        'scope',
        pick(found, true, (work) => found.scope.has(work)),
      )
    }
    if (target === null && tags.length > 0) target = tried('reach', pick(found, true, inAny(tags.map(reachOf))))
    if (target === null && found.wide.size > 0) {
      const named = tried(
        'series',
        pick(found, true, (work) => found.wide.has(work)),
      )
      target = named ?? null
    }
    const broad = outward(graph.above, ...tags)
    if (target === null && broad.length > 0) target = tried('franchise', pick(found, true, inAny(broad.map(reachOf))))
    if (target === null && found.scope.size === 0 && (!found.known || found.drawn)) {
      const placed = !found.plain && tags.some((tag) => reachOf(tag).size > 0)
      const keys = new Map(
        [...found.keys].filter(([key, level]) => (found.plain || !coded(key)) && (!placed || level >= KIN_LEVEL)),
      )
      target = tried(
        'bangumi-wide',
        pick({ ...found, keys }, false, () => true),
      )
      if (target && found.drawn) {
        const verdict = judged(found, target)
        const whole = wholly(found, target)
        if (ownTitle(found, target)) verdict.backed.push('name')
        const unheard = verdict.backed.length === 0 && !found.plain && !whole
        if (unheard || (verdict.backed.length === 0 && verdict.denied.length > 0)) {
          doubted.push({ root, found, target, tags, whole, verdict })
          trace?.reasons.set(root, 'stranger')
          describe(root, found, steps, tags)
          continue
        }
      }
    }
    place(root, found, target, () => characterMiss(found, steps, tags))
    describe(root, found, steps, tags)
  }
  const learned = learnedReach(held, appears)
  const shared = sharedWorks(
    doubted.flatMap(({ tags, target, whole }) => (whole ? [{ tags, works: appearing(target) }] : [])),
  )
  let strangers = 0
  for (const { root, found, target, tags, whole, verdict } of doubted) {
    const akin = [...appearing(target)].some((work) =>
      tags.some((tag) => learned.get(tag)?.has(work) || shared.get(tag)?.has(work)),
    )
    const unheard = !found.plain && !whole
    if (akin || !(unheard || isStranger(verdict, whole, tags.some(castKnown)))) place(root, found, target)
    else strangers++
  }
  const words = new Map<string, string[][]>()
  for (const [key, at] of holders) {
    if (!key.startsWith('latin|')) continue
    for (const person of at) words.set(person, [...(words.get(person) ?? []), key.slice('latin|'.length).split(' ')])
  }
  const among = (mine: readonly string[], theirs: readonly string[]) => mine.every((word) => theirs.includes(word))
  const partly = ({ keys }: Pending, sets: readonly ReadonlySet<string>[]) => {
    const mine = [...keys.keys()].filter((key) => key.startsWith('latin|')).map((key) => key.slice(6).split(' '))
    const named = new Set<string>()
    for (const set of sets) {
      if (set.size > PART_WORKS) continue
      for (const work of set) {
        for (const person of people.get(work) ?? []) {
          if (words.get(person)?.some((theirs) => mine.some((each) => each.length >= 2 && among(each, theirs)))) {
            named.add(person)
          }
        }
      }
    }
    return named.size === 1 ? [...named][0] : undefined
  }
  for (const [root, found] of inOrder) {
    if (union.anchored(root)) continue
    const tags = majors(found)
    const parent = formOf(found, tags) ?? inherited(found, tags)
    if (parent !== null) {
      place(root, found, parent)
      continue
    }
    const sets = tags.flatMap((tag) => {
      const votes = worksOf(tag).size > 0 ? undefined : learned.get(tag)
      return votes ? [new Set(votes.keys())] : []
    })
    const target = sets.length > 0 ? pick(found, true, inAny(sets)) : null
    if (target) {
      place(root, found, target)
      continue
    }
    const all = [...tags.map(reachOf), ...sets].filter((set) => set.size > 0)
    if (target === null && all.length > 0) place(root, found, partly(found, all))
  }
  const ranksOf = new Map<string, number>()
  const tagged = new Set<string>()
  const spelled = new Map<string, Set<string>>()
  const sounding = new Map<string, Set<string>>()
  const spell = (root: string, names: readonly Name[]) => {
    spelled.set(root, spellingsOf(names).union(spelled.get(root) ?? new Set()))
    sounding.set(root, soundsOf(names).union(sounding.get(root) ?? new Set()))
  }
  const calledBy = (root: string) => ({
    spelled: spelled.get(root) ?? new Set<string>(),
    sounds: sounding.get(root) ?? new Set<string>(),
  })
  for (const { source, entry } of staged) {
    if (entry.kind !== 'character' || entry.attach) continue
    const root = union.find(node('character', entry.id))
    if (source === 'danbooru') {
      ranksOf.set(entry.id.slice(DANBOORU.length), entry.rank ?? 0)
      if (union.anchored(root)) tagged.add(root)
    }
    if (source === 'danbooru' || source === BANGUMI) spell(root, entry.names)
  }
  const casts = new Map<string, Person[]>()
  const castIn = (tags: readonly string[]) => {
    const key = tags.join(' ')
    const known = casts.get(key)
    if (known) return known
    const roots = new Set([...wideOf(tags)].flatMap((work) => [...(people.get(work) ?? [])]))
    const cast = [...roots].map((root) => ({
      root,
      ...calledBy(root),
      get tagged() {
        return tagged.has(root)
      },
    }))
    casts.set(key, cast)
    return cast
  }
  const isCostume = (tag: string) => qualifiers(tag.replace(/_/g, ' ')).quals.length > 1
  const isForm = (tag: string) => outward(graph.forms, tag).length > 0
  const standingOf = (found: Pending, tags: readonly string[], names: ReadonlySet<string>) => {
    const { named } = testify(found.tags)
    const line = new Set([...tags, ...outward(graph.above, ...tags)])
    const near = (tag: string) => line.has(tag) || outward(graph.above, tag).some((up) => line.has(up))
    const vouches = (witness: Witness) => [...(named.get(witness) ?? [])].some(near)
    return {
      posts: found.posts,
      share: Math.max(
        0,
        ...found.copyrights.flatMap((drawn) => tags.map((tag) => shareOf(drawn, tag, copyrights.sizes))),
      ),
      vouched: (vouches('list') || vouches('page')) && !found.tags.some(isCostume),
      comparable: !tags.some(castKnown) || [...names].some(japanese),
    }
  }
  let spared = 0
  for (const [root, found] of inOrder) {
    const tags = majors(found)
    if (union.anchored(root) || tags.length === 0 || found.tags.some(isForm)) continue
    if (!isKnown(standingOf(found, tags, spelled.get(root) ?? new Set()))) continue
    const also = [...new Set(found.copyrights.flatMap((drawn) => drawnAlso(drawn, ALSO_DRAWN)))]
    const full = new Map([...found.keys].filter(([, level]) => FULL.has(level)))
    const elsewhere = pick({ ...found, keys: full }, true, inAny(also.map(reachOf)))
    if (elsewhere) place(root, found, elsewhere)
    if (union.anchored(root)) {
      tagged.add(union.find(root))
      continue
    }
    const seat = seatOf(calledBy(root), castIn(tags))
    if (seat === 'unsure') spared++
    else if (seat !== 'alone') {
      place(root, found, seat.of)
      tagged.add(seat.of)
    } else {
      const [tag = ''] = found.tags.toSorted((a, b) => (ranksOf.get(b) ?? 0) - (ranksOf.get(a) ?? 0) || byText(a, b))
      union.settle(node('character', `${DANBOORU}${tag}`))
      hold(root, found.copyrights)
      graph.alone.set(root, tags)
    }
  }
  const lone = new Map<string, Set<string>>()
  for (const root of graph.alone.keys())
    for (const key of pending.get(root)?.keys.keys() ?? []) remember(lone, key, root)
  const under = new Map([...graph.alone].map(([root, tags]) => [root, wideOf(tags)] as const))
  for (const [root, found] of inOrder) {
    if (union.anchored(root)) continue
    const ups = found.tags.flatMap((tag) => [...outward(graph.forms, tag), ...guessed(tag, majors(found))])
    if (ups.some((tag) => graph.alone.has(union.find(node('character', `${DANBOORU}${tag}`))))) {
      const tags = majors(found)
      place(root, found, formOf(found, tags) ?? inherited(found, tags))
      continue
    }
    if (found.drawn) continue
    const works = found.scope.union(found.wide)
    const named = new Set(
      [...found.keys].flatMap(([key, level]) =>
        [...(lone.get(key) ?? [])].filter((at) =>
          works.size > 0 ? !works.isDisjointFrom(under.get(at) ?? new Set()) : FULL.has(level),
        ),
      ),
    )
    if (named.size === 1) place(root, found, [...named][0])
  }
  headsOf(union, graph, learned, staged)
  console.log(
    `build: ${graph.alone.size} characters Bangumi lacks are entities of their own, ${spared} left out as someone there may be them`,
  )
  console.log(`build: kept ${strangers} tags off a namesake no witness places in their series`)
  console.log(`build: kept ${separate} tags off a character whose other tags are drawn in other works`)
  return attached
}

export function calledAs(
  staged: readonly Staged[],
  namesOf = ({ names, link = [] }: Entry) => [...names.map((name) => name.text), ...link],
): (names: readonly Name[]) => string[] {
  const keyOf = (text: string) => flat(qualifiers(text).base.replace(SERIES, ''))
  const named = new Map<string, Set<string>>()
  for (const { entry } of staged) {
    if (entry.family) for (const text of namesOf(entry)) remember(named, keyOf(text), entry.id)
  }
  return (names) => [...new Set(names.flatMap((name) => [...(named.get(keyOf(name.text)) ?? [])]))]
}

function seriesAlone(union: Union, staged: readonly Staged[], { families }: WorkGraph) {
  return staged.flatMap(({ entry }) => {
    const self = node('work', entry.id)
    if (entry.attach || entry.kind !== 'work' || !entry.parts || !union.has(self) || union.anchored(self)) return []
    return [{ entry, self, own: entry.refs?.find((tag) => families.has(tag)), held: partsHeld(union, entry) }]
  })
}

function nameSeries(union: Union, staged: readonly Staged[], graph: WorkGraph): number {
  const tagsCalled = calledAs(staged)
  const tagsNamed = calledAs(staged, ({ names }) => names.flatMap(({ text, kind }) => (kind === 'main' ? [text] : [])))
  const sizes = new Map<string, number>()
  const sizeOf = (tag: string) => {
    const size = sizes.get(tag) ?? worksUnder(graph, tag).size
    sizes.set(tag, size)
    return size
  }
  const all = seriesAlone(union, staged, graph).flatMap(({ entry, self, own, held }) => {
    if (own || held.size === 0) return []
    const shared = tagsCalled(entry.names).filter((tag) => !held.isDisjointFrom(worksUnder(graph, tag)))
    return [{ entry, self, held, shared }]
  })
  const taken = new Set(all.flatMap(({ shared }) => shared))
  let named = 0
  for (const { entry, self, held, shared } of all) {
    if (shared.length > 0) continue
    const official = entry.names.filter(({ kind }) => kind === 'official')
    const whole = new Set(tagsNamed(official))
    const alike = (work: string) => [...held].some((part) => namedAlike(graph.spoken.get(work), graph.spoken.get(part)))
    const means = (tag: string) => {
      const { works, sure, guessed } = graph.families.get(tag) as Family
      if (sure || taken.has(tag) || workless(graph, tag)) return false
      return works.length > 0 && !guessed ? works.every(alike) : whole.has(tag) || worksBelow(graph, tag).length === 0
    }
    const called = tagsCalled(official)
    const plain = called.filter((tag) => qualifiers(tag).quals.every(open))
    const [tag] = (plain.length > 0 || called.length > 1 ? plain : called)
      .filter(means)
      .sort((a, b) => Number(whole.has(b)) - Number(whole.has(a)) || sizeOf(b) - sizeOf(a))
    const family = tag && graph.families.get(tag)
    if (!family) continue
    family.series = [...(family.series ?? []), self]
    family.parts.push(...(entry.parts ?? []).map((part) => node('work', part)))
    if (family.guessed) family.reached = new Set()
    else family.loose.push(...family.works)
    family.works = []
    family.head = undefined
    family.guessed = false
    graph.natures.set(tag, 'franchise')
    named++
  }
  return named
}

function attachSeries(union: Union, staged: readonly Staged[], graph: WorkGraph): number {
  const tagsCalled = calledAs(staged)
  const under = new Map<string, Set<string>>()
  const worksOf = (tag: string) => {
    const works = under.get(tag) ?? worksUnder(graph, tag)
    under.set(tag, works)
    return works
  }
  for (const { entry } of staged) {
    const own = !entry.attach && entry.kind === 'work' && entry.refs?.find((tag) => graph.families.has(tag))
    if (own) graph.families.get(own)?.parts.push(...(entry.parts ?? []).map((part) => node('work', part)))
  }
  let attached = 0
  for (const { entry, self, held } of seriesAlone(union, staged, graph)) {
    const fits = tagsCalled(entry.names)
      .map((tag) => {
        const works = worksOf(tag)
        const head = graph.families.get(tag)?.head
        return {
          tag,
          at: head ?? node('work', tag),
          own: head ? 0 : 1,
          size: works.size,
          holds: held.intersection(works).size,
        }
      })
      .filter(({ at, holds }) => holds > 0 && union.has(at) && union.anchored(at))
      .sort((a, b) => b.holds - a.holds || b.own - a.own || a.size - b.size)
    const [best] = fits
    const equal = fits.filter(({ holds, own, size }) => holds === best?.holds && own === best.own && size === best.size)
    if (!best || new Set(equal.map(({ at }) => at)).size > 1 || !union.union(best.at, self)) continue
    attached++
    graph.families.get(best.tag)?.parts.push(...(entry.parts ?? []).map((part) => node('work', part)))
  }
  return attached
}

export function nestedIn(long: string, short: string): boolean {
  if (long === short) return false
  const [space = '', body = ''] = long.split('|')
  const [other = '', part = ''] = short.split('|')
  if (space !== other) return false
  if (space !== 'latin') return body.includes(part)
  const words = body.split(' ')
  return part.split(' ').every((word) => words.includes(word))
}

function learnedReach(
  held: ReadonlyMap<string, readonly Drawn[]>,
  appears: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, Map<string, number>> {
  const votes = new Map<string, Map<string, number>>()
  const members = new Map<string, number>()
  for (const [person, drawn] of held) {
    const tags = new Set(drawn.flatMap((each) => ownersOf(each)))
    for (const tag of tags) {
      members.set(tag, (members.get(tag) ?? 0) + 1)
      const works = votes.get(tag) ?? new Map<string, number>()
      for (const work of appears.get(person) ?? []) works.set(work, (works.get(work) ?? 0) + 1)
      votes.set(tag, works)
    }
  }
  const out = new Map<string, Map<string, number>>()
  for (const [tag, works] of votes) {
    const least = Math.max(LEARNED_VOTES, LEARNED_SHARE * (members.get(tag) ?? 0))
    const kept = [...works].filter(([, count]) => count >= least)
    if (kept.length > 0) out.set(tag, new Map(kept))
  }
  return out
}

function headsOf(
  union: Union,
  graph: WorkGraph,
  learned: ReadonlyMap<string, ReadonlyMap<string, number>>,
  staged: Staged[],
): void {
  const media = new Map<string, Medium>()
  const titled = new Map<string, string[]>()
  const links = new Map<string, readonly string[]>()
  for (const s of staged) {
    if (s.entry.family) links.set(s.entry.id, s.entry.link ?? [])
    if (s.source !== BANGUMI || s.entry.kind !== 'work' || s.entry.attach) continue
    const at = union.find(node('work', s.entry.id))
    const found = mediaOf(s)[0]
    if (found) media.set(at, MATCHED_AS[found] ?? found)
    titled.set(
      at,
      s.entry.names.filter((name) => name.kind !== 'reading').map((name) => flat(name.text)),
    )
  }
  const year = (work: string) => graph.years.get(work) ?? Number.POSITIVE_INFINITY
  const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  const earliest = (works: readonly string[]) => works.toSorted((a, b) => year(a) - year(b) || byName(a, b))[0]
  for (const [id, family] of graph.families) {
    const votes = learned.get(id.slice(DANBOORU.length))
    if (family.works.length > 0 || workless(graph, id) || worksBelow(graph, id).length > 0 || !votes?.size) continue
    const counts = new Map<Medium, number>()
    for (const work of votes.keys()) {
      const medium = media.get(work)
      if (medium) counts.set(medium, (counts.get(medium) ?? 0) + 1)
    }
    const [usual] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? []
    const words = (links.get(id) ?? [])
      .map((text) => flat(text))
      .filter((word) => [...word].length >= (japanese(word) ? 2 : LATIN_TITLE))
    const named = [...votes.keys()].filter((work) =>
      titled.get(work)?.some((title) => words.some((word) => title.includes(word))),
    )
    const exact = graph.named.get(id) ?? []
    const head =
      earliest(exact.filter((work) => votes.has(work))) ??
      earliest(exact.filter((work) => media.get(work) === usual)) ??
      named.toSorted((a, b) => (votes.get(b) ?? 0) - (votes.get(a) ?? 0) || year(a) - year(b) || byName(a, b))[0]
    if (!head) continue
    family.works = [head]
    family.guessed = true
    family.head = head
    family.reached = closure(graph.kin, [head])
  }
}

function joinStores(union: Union, staged: Staged[], stores: [string, string, number | undefined][]): number {
  const years = new Map<string, Set<number>>()
  for (const { source, entry } of staged) {
    if (source === BANGUMI || entry.attach || entry.kind !== 'work' || !entry.year) continue
    const root = union.find(node('work', entry.id))
    years.set(root, (years.get(root) ?? new Set()).add(entry.year))
  }
  let joined = 0
  for (const [self, key, year] of stores) {
    if (union.has(key)) {
      if (union.anchored(key)) continue
      if (!close(years.get(union.find(key)), year ? new Set([year]) : undefined)) continue
    }
    if (union.union(self, key)) joined++
  }
  return joined
}

export function link(
  staged: Staged[],
  hide = false,
  copyrights: Copyrights = NO_COPYRIGHTS,
  trace?: Trace,
): { union: Union; graph: WorkGraph } {
  const spine = new Set<string>()
  for (const s of staged) {
    if (s.source === BANGUMI && !s.entry.attach && s.entry.kind) spine.add(node(s.entry.kind, s.entry.id))
  }
  const union = new Union((key) => spine.has(key))
  for (const key of spine) union.add(key)
  const stores: [self: string, key: string, year: number | undefined][] = []
  for (const s of staged) {
    const { entry } = s
    if (entry.attach || !entry.kind) continue
    const self = node(entry.kind, entry.id)
    union.add(self)
    const own = `${entry.id.slice(0, entry.id.indexOf(':'))}:`
    for (const ref of entry.refs ?? []) {
      if (hide && entry.kind === 'character' && !ref.startsWith(own)) continue
      if (s.source === BANGUMI && ref.startsWith(STORE)) stores.push([self, node(entry.kind, ref), entry.year])
      else union.union(self, node(entry.kind, ref))
    }
  }
  console.log(`build: refused ${union.refused} id links that would join two Bangumi entries`)
  console.log(`build: took ${joinStores(union, staged, stores)} store pages Bangumi links to of the year it gives`)
  trace?.follow(union)
  const works = attachWorks(union, staged, trace)
  console.log(
    `build: attached ${works} works by a Japanese title, or failing that a game's Latin title, only one Bangumi work of that medium and year has`,
  )
  const graph = workGraph(union, staged, workTitles(union, staged), workNames(union, staged), copyrights)
  const characters = attachCharacters(union, staged, graph, copyrights, trace)
  console.log(`build: attached ${characters} characters by a name only one Bangumi character in reach has`)
  const started = attachByTitleStart(union, staged, graph)
  console.log(`build: ${started} copyright tags took the works whose titles start with their names`)
  console.log(`build: ${nameSeries(union, staged, graph)} copyright tags are the series of their name`)
  const alone = settleFamilies(graph, staged)
  console.log(`build: ${alone} copyright tags with narrower tags are a franchise no work of theirs stands for`)
  for (const [id, { head, series = [] }] of graph.families) {
    const self = node('work', id)
    if (head && union.has(self)) union.union(head, self)
    else if (!head && graph.natures.get(id) !== 'term') union.settle(self)
    for (const item of series) union.union(self, item)
  }
  const series = attachSeries(union, staged, graph)
  console.log(
    `build: attached ${series} series to what stands for the tag of their name that holds the most of their parts`,
  )
  return { union, graph }
}
