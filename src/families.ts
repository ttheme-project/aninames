import type { Staged } from './build.ts'
import { type Copyrights, qualifierOwners } from './copyrights.ts'
import { crossoversOf, gatheringsOf, joinedParts, tiesOf, withoutGatherings } from './graph.ts'
import { formsOf, inside, linesOf, outward, standing, type Ties, turned } from './lineage.ts'
import type { Entry, Nature } from './model.ts'
import { flat, japanese, open, qualifiers, titleKey, titleWords } from './text.ts'
import { node, type Union } from './union.ts'

const BANGUMI = 'bangumi'

const TAG = 'danbooru:'

const HUB = 200

const LATIN_TITLE = 4

const MARKS = /[∀√∞≡≠≒∽∇∴]/gu

export const LEAST_LETTERS = 5

const LEAST_NAME = 2

export const LEAST_WITHIN = 3

const YEAR = /^\d{4}$/

const NUMBERED = /^(?:\d|[ivx]+(?![a-z]))/

const SET_OFF = /^[\p{L}\p{N}]+\s*[:：~～〜–—-]/u

const MOST_STARTING = 100

const MANY_STARTING = 20

const DOMINANT = 10

const NEAREST_HOPS = 2

export const MOST_GROUP = 60

export const INHERITED = 2

export interface Family {
  works: string[]
  head: string | undefined
  reached: Set<string>
  loose: string[]
  parts: string[]
  sure: boolean
  guessed?: boolean
  series?: string[]
}

export interface WorkGraph {
  links: Map<string, Set<string>>
  gathered: ReadonlySet<string>
  crossed: ReadonlySet<string>
  kin: Ties
  titles: Map<string, Set<string>>
  families: Map<string, Family>
  named: Map<string, string[]>
  years: Map<string, number>
  collected: Map<string, number>
  spoken: Map<string, Set<string>>
  natures: Map<string, Nature>
  tied: (a: string, b: string) => boolean
  above: Ties
  below: Ties
  forms: Ties
  alone: Map<string, string[]>
}

export function titleName(text: string): string {
  return `${flat(text)}${text.match(MARKS)?.join('') ?? ''}`
}

export function tagTitle(ref: string): string {
  return flat(qualifiers(ref.slice(TAG.length).replace(/_/g, ' ')).base)
}

export function groupsOf(nodes: readonly string[], tied: (a: string, b: string) => boolean): string[][] {
  const parent = new Map(nodes.map((at) => [at, at]))
  const find = (at: string): string => {
    let root = at
    for (let next = parent.get(root); next !== undefined && next !== root; next = parent.get(root)) root = next
    return root
  }
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i] as string
      const b = nodes[j] as string
      const ra = find(a)
      const rb = find(b)
      if (ra !== rb && tied(a, b)) parent.set(rb, ra)
    }
  }
  const groups = new Map<string, string[]>()
  for (const at of nodes) {
    const root = find(at)
    const group = groups.get(root)
    if (group) group.push(at)
    else groups.set(root, [at])
  }
  return [...groups.values()]
}

export function familyOf(
  groups: readonly string[][],
  anchors: ReadonlySet<string>,
  named: ReadonlySet<string> = new Set(),
): string[] {
  const anchored = groups.filter((group) => group.some((at) => anchors.has(at)))
  if (anchored.length > 0) return anchored.flat()
  const titled = groups.filter((group) => group.some((at) => named.has(at)))
  if (titled.length === 1) return titled[0] ?? []
  const [largest = [], second = []] = [...groups].sort((a, b) => b.length - a.length)
  if (groups.length <= 1) return largest
  const total = groups.reduce((sum, group) => sum + group.length, 0)
  return largest.length >= 2 && largest.length > second.length && largest.length * 2 > total ? largest : []
}

function meets(a: ReadonlySet<string> | undefined, b: ReadonlySet<string> | undefined, keep = (_: string) => true) {
  if (!a || !b) return false
  const [small, large] = a.size < b.size ? [a, b] : [b, a]
  for (const at of small) if (large.has(at) && keep(at)) return true
  return false
}

function remember(map: Map<string, Set<string>>, key: string, value: string): void {
  const set = map.get(key) ?? new Set<string>()
  set.add(value)
  map.set(key, set)
}

export function closure(links: ReadonlyMap<string, ReadonlySet<string>>, from: readonly string[]): Set<string> {
  const reached = new Set(from)
  for (const queue = [...from]; queue.length > 0; ) {
    for (const other of links.get(queue.pop() as string) ?? []) {
      if (reached.has(other)) continue
      reached.add(other)
      queue.push(other)
    }
  }
  for (const root of from) reached.delete(root)
  return reached
}

export function workNames(union: Union, staged: readonly Staged[]): Map<string, Set<string>> {
  const names = new Map<string, Set<string>>()
  for (const { entry } of staged) {
    if (entry.attach || entry.kind !== 'work') continue
    const at = node('work', entry.id)
    if (!union.anchored(at)) continue
    const root = union.find(at)
    for (const name of entry.names) {
      if (!japanese(name.text)) continue
      const key = titleName(name.text)
      if (key) remember(names, key, root)
    }
  }
  return names
}

const titleOf = (text: string) => (japanese(text) ? titleName(text) : titleKey(text))

function ownNamesOf(staged: readonly Staged[], above: Ties): Map<string, string[]> {
  const names = new Map(
    staged.flatMap(({ entry }) => (entry.family ? [[entry.id.slice(TAG.length), entry] as const] : [])),
  )
  return new Map(
    [...names].map(([tag, { link = [], names: said }]) => {
      const { base, quals } = qualifiers(tag.replace(/_/g, ' '))
      const own = said.flatMap(({ text, kind }) => (kind === 'main' ? [text] : []))
      const main = new Set([...own, ...(quals.some((qual) => YEAR.test(qual)) ? [] : [base])].map(titleOf))
      const lent = new Set(outward(above, tag).flatMap((up) => (names.get(up)?.link ?? []).map(titleOf)))
      return [tag, link.filter((text) => main.has(titleOf(text)) || !lent.has(titleOf(text)))]
    }),
  )
}

export function workGraph(
  union: Union,
  staged: readonly Staged[],
  titles: Map<string, Set<string>>,
  names: ReadonlyMap<string, ReadonlySet<string>>,
  copyrights: Copyrights,
): WorkGraph {
  const workRoot = (ref: string) => {
    const key = node('work', ref)
    return union.has(key) ? union.find(key) : undefined
  }
  const links = new Map<string, Set<string>>()
  const cast = new Map<string, Set<string>>()
  const casts = new Map<string, Set<string>>()
  const years = new Map<string, number>()
  const collected = new Map<string, number>()
  const spoken = new Map<string, Set<string>>()
  const labels = new Map<string, Set<string>>()
  const titledAs = new Map<string, Set<string>>()
  const joined = new Map<string, string[][]>()
  for (const { source, entry } of staged) {
    if (entry.attach || !entry.kind) continue
    if (entry.kind === 'work') {
      const at = node('work', entry.id)
      if (!union.anchored(at)) continue
      const root = union.find(at)
      if (entry.year) years.set(root, Math.min(years.get(root) ?? Number.POSITIVE_INFINITY, entry.year))
      for (const { text, kind } of entry.names) {
        if (kind === 'official' || kind === 'main') remember(titledAs, titleOf(text), root)
      }
      for (const other of tiesOf(entry)) {
        const there = workRoot(other)
        if (!there || there === root || !union.anchored(there)) continue
        remember(links, root, there)
        remember(links, there, root)
      }
      if (source !== BANGUMI) continue
      collected.set(root, entry.rank ?? 0)
      spoken.set(root, new Set(entry.names.map((name) => titleName(name.text))))
      labels.set(root, new Set(entry.labels?.map(flat)))
      const parts = entry.names.map((name) => joinedParts(name.text)).filter((each) => each.length > 0)
      if (parts.length > 0) joined.set(root, parts)
    } else if (source === BANGUMI) {
      const person = union.find(node('character', entry.id))
      for (const work of entry.works ?? []) {
        const there = workRoot(work)
        if (!there) continue
        remember(cast, there, person)
        remember(casts, person, there)
      }
    }
  }
  const small = (person: string) => (casts.get(person)?.size ?? 0) <= HUB
  const tied = (a: string, b: string) =>
    (links.get(a)?.has(b) ?? false) || meets(links.get(a), links.get(b)) || meets(cast.get(a), cast.get(b), small)
  const titledBy = (text: string): ReadonlySet<string> => {
    if (japanese(text)) return names.get(titleName(text)) ?? new Set<string>()
    const key = titleKey(text)
    return (key.replace(/\s+/g, '').length >= LATIN_TITLE ? titles.get(key) : undefined) ?? new Set<string>()
  }
  const families = new Map<string, Family>()
  const named = new Map<string, string[]>()
  const natures = new Map<string, Nature>()
  for (const { entry } of staged) if (entry.nature) natures.set(entry.id, entry.nature)
  const called = new Map(
    staged.flatMap(({ entry }) =>
      entry.family ? [[entry.id.slice(TAG.length), (entry.link ?? []).map(flat)] as const] : [],
    ),
  )
  const above = linesOf(staged, copyrights)
  const ownNames = ownNamesOf(staged, above)
  const wholly = new Map<string, Set<string>>()
  for (const [tag, texts] of ownNames) {
    const own = workRoot(`${TAG}${tag}`)
    if (own && union.anchored(own)) remember(wholly, own, tag)
    for (const text of texts) for (const root of titledAs.get(titleOf(text)) ?? []) remember(wholly, root, tag)
  }
  const ownerOf = qualifierOwners(called.keys(), copyrights)
  const saysSo = (root: string, owner: string) =>
    (called.get(owner) ?? []).some(
      (name) =>
        labels.get(root)?.has(name) ||
        (name.length >= (japanese(name) ? LEAST_WITHIN : LEAST_LETTERS) &&
          [...(spoken.get(root) ?? [])].some((title) => title.includes(name))),
    )
  const borrowed = ({ id, link = [] }: Entry, candidates: ReadonlySet<string>, anchors: ReadonlySet<string>) => {
    const tag = id.slice(TAG.length)
    const own = ownNames.get(tag) ?? []
    const foundBy = (texts: readonly string[]) => new Set(texts.flatMap((text) => [...titledBy(text)]))
    const lent = foundBy(link.filter((text) => !own.includes(text)))
      .difference(foundBy(own))
      .difference(anchors)
    const sure = [...candidates].filter((root) => anchors.has(root) || wholly.get(root)?.has(tag))
    if (lent.size === 0 || sure.length === 0) return []
    const broader = new Set(outward(above, tag))
    const began = Math.min(...sure.map((root) => years.get(root) ?? Number.POSITIVE_INFINITY))
    const elsewhere = (root: string) => [...(wholly.get(root) ?? [])].some((other) => !broader.has(other))
    return [...lent].filter((root) => (years.get(root) ?? began) < began || elsewhere(root))
  }
  for (const { entry } of staged) {
    if (!entry.family) continue
    if (workless({ natures }, entry.id)) {
      families.set(entry.id, { works: [], head: undefined, reached: new Set(), loose: [], parts: [], sure: false })
      continue
    }
    const anchors = new Set<string>()
    const own = workRoot(entry.id)
    if (own && union.anchored(own)) anchors.add(own)
    const candidates = new Set(anchors)
    for (const text of entry.link ?? []) {
      for (const root of titledBy(text)) candidates.add(root)
      if (japanese(text)) continue
      for (const root of titles.get(titleKey(text)) ?? []) {
        if ([...anchors].some((anchor) => links.get(anchor)?.has(root))) candidates.add(root)
      }
    }
    const owner = ownerOf(entry.id.slice(TAG.length))
    const fits = (root: string) => !owner || anchors.has(root) || saysSo(root, owner)
    for (const root of candidates) if (!fits(root)) candidates.delete(root)
    for (const root of borrowed(entry, candidates, anchors)) candidates.delete(root)
    const main = entry.names
      .filter((name) => name.kind === 'main')
      .flatMap((name) => [...titledBy(name.text)].filter(fits))
    if (main.length > 0) named.set(entry.id, main)
    const works = familyOf(groupsOf([...candidates], tied), anchors, new Set(main))
    const head = works.find((root) => anchors.has(root)) ?? firstOf(works, years, collected)
    families.set(entry.id, { works, head, reached: new Set(), loose: [], parts: [], sure: anchors.size > 0 })
  }
  const gathered = gatheringsOf(links, spoken)
  const crossed = crossoversOf(links, spoken, joined)
  const kin = kinOf({ links, spoken, gathered, crossed }, new Set([...families.values()].flatMap(({ works }) => works)))
  for (const family of families.values()) family.reached = closure(kin, family.works)
  const below = turned(above)
  const forms = formsOf(staged)
  return {
    links,
    gathered,
    crossed,
    kin,
    titles,
    families,
    named,
    years,
    collected,
    spoken,
    natures,
    tied,
    above,
    below,
    forms,
    alone: new Map(),
  }
}

export function kinOf(
  { links, spoken, gathered, crossed }: Pick<WorkGraph, 'links' | 'spoken' | 'gathered' | 'crossed'>,
  known: ReadonlySet<string>,
): Map<string, Set<string>> {
  return withoutGatherings(links, spoken, gathered.difference(known), crossed)
}

function firstOf(
  works: readonly string[],
  years: ReadonlyMap<string, number>,
  collected: ReadonlyMap<string, number>,
): string | undefined {
  const year = (work: string) => years.get(work) ?? Number.POSITIVE_INFINITY
  const most = (work: string) => collected.get(work) ?? 0
  return works.toSorted((a, b) => year(a) - year(b) || most(b) - most(a) || (a < b ? -1 : a > b ? 1 : 0))[0]
}

export function workless({ natures }: Pick<WorkGraph, 'natures'>, id: string): boolean {
  return natures.has(id) && natures.get(id) !== 'franchise'
}

export function worksBelow({ below, families }: WorkGraph, id: string): string[] {
  return [...new Set(outward(below, id.slice(TAG.length)).flatMap((tag) => families.get(`${TAG}${tag}`)?.works ?? []))]
}

export function worksUnder(graph: WorkGraph, id: string): Set<string> {
  const { works = [], loose = [], reached = [] } = graph.families.get(id) ?? {}
  return new Set([...works, ...loose, ...reached, ...worksBelow(graph, id)])
}

export function partsHeld(union: Union, { parts = [] }: Entry): Set<string> {
  const known = parts.map((part) => node('work', part)).filter((at) => union.has(at) && union.anchored(at))
  return new Set(known.map((at) => union.find(at)))
}

export function worksMeant(union: Union, staged: readonly Staged[], graph: WorkGraph): (ref: string) => string[] {
  const held = new Map<string, Set<string>>()
  const hold = (id: string, works: ReadonlySet<string>) => {
    const root = union.find(node('work', id))
    held.set(root, works.union(held.get(root) ?? new Set()))
  }
  for (const id of graph.families.keys()) if (union.has(node('work', id))) hold(id, worksUnder(graph, id))
  for (const { entry } of staged)
    if (!entry.attach && entry.kind === 'work' && entry.parts) hold(entry.id, partsHeld(union, entry))
  return (ref) => {
    const at = node('work', ref)
    if (!union.has(at)) return []
    const root = union.find(at)
    return union.anchorOf(at)?.startsWith(node('work', BANGUMI)) ? [root] : [...(held.get(root) ?? [])]
  }
}

export function settleFamilies(graph: WorkGraph, staged: readonly Staged[]): number {
  const year = (work: string) => graph.years.get(work) ?? Number.POSITIVE_INFINITY
  const collected = (work: string) => graph.collected.get(work) ?? 0
  const settled: [Family, string[], string[]][] = []
  for (const { entry } of staged) {
    const family = entry.family && graph.families.get(entry.id)
    if (!family || family.sure || family.works.length === 0) continue
    const below = worksBelow(graph, entry.id)
    if (below.length === 0) continue
    const { quals } = qualifiers(entry.id)
    const series = graph.natures.has(entry.id) || quals.some(open)
    const first = Math.min(...below.map(year))
    const began = (work: string) => series && Number.isFinite(year(work)) && year(work) <= first
    const works = family.works.filter(
      (work) => began(work) || below.some((other) => other === work || graph.tied(work, other)),
    )
    const names = new Set((entry.link ?? []).map(titleName))
    const called = works.filter((work) => [...(graph.spoken.get(work) ?? [])].some((name) => names.has(name)))
    const narrower = outward(graph.below, entry.id.slice(TAG.length)).map((tag) => `${TAG}${tag}`)
    const others = narrower.filter((tag) => tagTitle(tag) !== tagTitle(entry.id))
    const lent = new Set(others.flatMap((tag) => graph.families.get(tag)?.works ?? []))
    const own = series ? [] : standing({ works: called, below, lent }, year, collected)
    settled.push([family, own, works.filter((work) => !own.includes(work))])
  }
  for (const [family, own, loose] of settled) {
    family.works = own
    family.loose = loose
    if (!own.includes(family.head ?? '')) family.head = firstOf(own, graph.years, graph.collected)
  }
  return settled.filter(([, own]) => own.length === 0).length
}

export function startsWith(title: readonly string[], words: readonly string[]): boolean {
  return words.every((word, at) => title[at] === word)
}

export function dominantOf(ranks: ReadonlyMap<string, number>): string[] {
  const top = Math.max(0, ...ranks.values())
  return [...ranks.keys()].filter((root) => (ranks.get(root) ?? 0) * DOMINANT >= top).sort()
}

export function attachByTitleStart(union: Union, staged: readonly Staged[], graph: WorkGraph): number {
  const starts = new Map<string, { words: string[]; root: string; rank: number; apart: boolean }[]>()
  for (const { source, entry } of staged) {
    if (source !== BANGUMI || entry.attach || entry.kind !== 'work') continue
    const at = node('work', entry.id)
    if (!union.anchored(at)) continue
    const root = union.find(at)
    for (const name of entry.names) {
      if (name.kind === 'reading' || japanese(name.text)) continue
      const words = titleWords(name.text)
      const first = words[0]
      if (!first) continue
      const list = starts.get(first)
      const title = { words, root, rank: entry.rank ?? 0, apart: SET_OFF.test(name.text) }
      if (list) list.push(title)
      else starts.set(first, [title])
    }
  }
  let attached = 0
  for (const { entry } of staged) {
    if (!entry.family || workless(graph, entry.id)) continue
    const family = graph.families.get(entry.id)
    if (!family || family.works.length > 0 || worksBelow(graph, entry.id).length > 0) continue
    const { base, quals } = qualifiers(entry.id.slice(entry.id.indexOf(':') + 1).replace(/_/g, ' '))
    if (!quals.every(open)) continue
    const words = titleWords(base)
    if (words.join('').length < LEAST_LETTERS) continue
    const found = new Map<string, number>()
    const apart = new Set<string>()
    for (const title of starts.get(words[0] ?? '') ?? []) {
      if (!startsWith(title.words, words)) continue
      found.set(title.root, Math.max(found.get(title.root) ?? 0, title.rank))
      if (title.apart) apart.add(title.root)
    }
    if (found.size === 0 || found.size > MOST_STARTING) continue
    const leading = dominantOf(found)
    const plain = quals.length === 0 || words.length > 1 || leading.length >= MANY_STARTING
    const works = plain || groupsOf(leading, graph.tied).length === 1 ? leading : leading.filter((at) => apart.has(at))
    if (works.length === 0) continue
    const year = (root: string) => graph.years.get(root) ?? Number.POSITIVE_INFINITY
    family.works = works
    family.guessed = true
    family.head = works.toSorted((a, b) => year(a) - year(b))[0]
    for (const work of closure(graph.kin, works)) family.reached.add(work)
    attached++
  }
  return attached
}

export interface KeyedWork {
  key: string
  year: number | undefined
  rank: number
  tag: string | undefined
  posts: number
  under?: string | undefined
  wide?: string | undefined
  hints?: readonly string[]
}

export interface FamilyKey {
  key: string
  tier: number
}

function* nearby(links: Ties, root: string): Generator<string[]> {
  const seen = new Set([root])
  let frontier = [root]
  for (let hop = 0; hop < NEAREST_HOPS; hop++) {
    const next = new Set(frontier.flatMap((at) => [...(links.get(at) ?? [])]))
    frontier = [...next].filter((at) => !seen.has(at))
    for (const at of frontier) seen.add(at)
    yield frontier
  }
}

function nearestTag(root: string, works: ReadonlyMap<string, KeyedWork>, links: Ties, above: Ties): string | undefined {
  for (const next of nearby(links, root)) {
    const tagged = next.flatMap((at) => {
      const work = works.get(at)
      const tag = work?.tag ?? work?.under ?? work?.wide
      return work && tag ? [{ tag, posts: work.posts }] : []
    })
    const [best] = tagged.sort((a, b) => b.posts - a.posts || (a.tag < b.tag ? -1 : 1))
    if (best) return inside(outward(above, best.tag)[0] ?? best.tag, works.get(root)?.hints ?? [], above)
  }
  return undefined
}

export function namedNearby(
  works: ReadonlyMap<string, KeyedWork>,
  links: Ties,
  names: Ties,
  above: Ties,
): (root: string, title: string) => string[] {
  const series = new Set(turned(above).keys())
  const known = (tag: string) => [...(names.get(tag) ?? [])]
  const ownNames = (tag: string) => {
    const broader = new Set(outward(above, tag).flatMap(known))
    return known(tag).filter((name) => name.length >= LEAST_NAME && !broader.has(name))
  }
  const holds = (title: string, name: string, tag: string) => {
    for (let at = title.indexOf(name); at >= 0; at = title.indexOf(name, at + 1)) {
      if (series.has(tag) || !NUMBERED.test(title.slice(at + name.length))) return true
    }
    return false
  }
  return (root, title) => {
    const tags = [...nearby(links, root)].flat().flatMap((at) => works.get(at)?.tag ?? [])
    const text = flat(title)
    return [...new Set(tags.flatMap((tag) => [tag, ...outward(above, tag)]))]
      .map((tag) => ({
        tag,
        length: Math.max(0, ...ownNames(tag).flatMap((name) => (holds(text, name, tag) ? name.length : []))),
      }))
      .filter(({ length }) => length > 0)
      .sort((a, b) => b.length - a.length || (a.tag < b.tag ? -1 : 1))
      .map(({ tag }) => tag)
  }
}

export function familyKeysOf(
  works: ReadonlyMap<string, KeyedWork>,
  links: ReadonlyMap<string, ReadonlySet<string>>,
  above: Ties = new Map(),
): Map<string, FamilyKey> {
  const out = new Map<string, FamilyKey>()
  const free = new Set<string>()
  for (const [root, work] of works) {
    if (work.tag) continue
    const near = work.under ?? nearestTag(root, works, links, above)
    const fits = near && (near === work.wide || outward(above, near).includes(work.wide ?? ''))
    const tag = work.under || fits ? near : (work.wide ?? near)
    if (tag) out.set(root, { key: tag, tier: INHERITED })
    else free.add(root)
  }
  const placed = new Set<string>()
  for (const start of free) {
    if (placed.has(start)) continue
    placed.add(start)
    const group = [start]
    for (let at = 0; at < group.length; at++) {
      for (const other of links.get(group[at] as string) ?? []) {
        if (!free.has(other) || placed.has(other)) continue
        placed.add(other)
        group.push(other)
      }
    }
    const year = (root: string) => works.get(root)?.year ?? Number.POSITIVE_INFINITY
    const rank = (root: string) => works.get(root)?.rank ?? 0
    const head = group.toSorted((a, b) => year(a) - year(b) || rank(b) - rank(a) || (a < b ? -1 : 1))[0] as string
    for (const root of group) {
      if (group.length > MOST_GROUP) out.set(root, { key: works.get(root)?.key ?? root, tier: 0 })
      else out.set(root, { key: works.get(head)?.key ?? head, tier: root === head ? 0 : 1 })
    }
  }
  return out
}
