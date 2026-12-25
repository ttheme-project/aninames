import { Database } from 'bun:sqlite'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { calledAlone } from './alone.ts'
import {
  type Copyrights,
  closestWork,
  type Drawn,
  drawnOf,
  majorsOf,
  ownersOf,
  readCopyrights,
  renamed,
  shareOf,
  upToDate,
} from './copyrights.ts'
import {
  type Family,
  type FamilyKey,
  familyKeysOf,
  type KeyedWork,
  kinOf,
  namedNearby,
  workNames as namesOfWorks,
  tagTitle,
  titleName,
  type WorkGraph,
  worksMeant,
  worksUnder,
} from './families.ts'
import { alike, levelsOf, tiesOf, upward, wordsOf } from './graph.ts'
import {
  type Appearance,
  type Choice,
  chosenOf,
  FLOOR,
  homeOf,
  learnedOf,
  type Spot,
  settledTiers,
  tierOf,
  weightOf,
} from './homes.ts'
import {
  castLines,
  keyOf,
  labelledUnder,
  nearestFirst,
  outward,
  placeIn,
  type Seat,
  type Ties,
  tie,
  turned,
  votedBy,
} from './lineage.ts'
import {
  type Entry,
  type GameGenre,
  type Genre,
  type Kind,
  LAYERS,
  type Layer,
  type Name,
  type NameKind,
  type Nature,
  ROLES,
  type Source,
  SPINE,
} from './model.ts'
import { licenses } from './pack.ts'
import { seatSeries, seriesOf } from './series.ts'
import { AUTHORITY } from './sources/authority.ts'
import { load, NAMES } from './sources/index.ts'
import { BANGUMI, link, MEDIUM_ORDER, type Medium, mediaOf } from './spine.ts'
import { readStage, stagePath } from './stage.ts'
import {
  flat,
  hangulForms,
  initials,
  isKana,
  japanese,
  kanaToRomaji,
  latinKey,
  partKey,
  qualifiers,
  soundKeys,
  titleKey,
} from './text.ts'
import { strangersIn, type Titled, titledUnder } from './titled.ts'
import { node, refOf, type Union } from './union.ts'

export const DIST = join(import.meta.dirname, '..', 'dist')

export interface Staged {
  source: string
  layer: Layer
  entry: Entry
  popularity: number
  below?: boolean
  form?: boolean
}

export async function readAll(): Promise<{ all: Staged[]; sources: Source[] }> {
  const all: Staged[] = []
  const sources: Source[] = []
  for (const name of NAMES) {
    if (!(await Bun.file(stagePath(name)).exists())) {
      console.log(`build: no stage for ${name}, skipped`)
      continue
    }
    const source = await load(name)
    sources.push(source)
    const entries: Entry[] = []
    for await (const entry of readStage(name)) entries.push(entry)
    for (const kind of ['work', 'character'] as const) {
      const ranked = entries
        .filter((e) => e.kind === kind && (e.rank ?? 0) > 0)
        .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
      const top = Math.log1p(ranked[Math.floor(0.99 * (ranked.length - 1))]?.rank ?? 0) || 1
      for (const e of ranked) {
        all.push({
          source: name,
          layer: source.layer,
          entry: e,
          popularity: Math.log1p(Math.max(0, e.rank ?? 0)) / top,
        })
      }
    }
    for (const e of entries) {
      if (e.kind === undefined || !((e.rank ?? 0) > 0))
        all.push({ source: name, layer: source.layer, entry: e, popularity: 0 })
    }
    console.log(`build: read ${name} (${source.layer}): ${entries.length} entries`)
  }
  return { all: upToDate(all), sources }
}

interface Entity {
  id: string
  kind: Kind
  layer: Layer
  members: Staged[]
  nature?: Nature
}

function resolveEntities(
  staged: Staged[],
  copyrights: Copyrights,
): { union: Union; graph: WorkGraph; entities: Map<string, Entity>; dropped: number } {
  const { union, graph } = link(staged, false, copyrights)
  const entities = new Map<string, Entity>()
  let dropped = 0
  for (const s of staged) {
    const { entry } = s
    if (entry.attach || !entry.kind) continue
    const key = node(entry.kind, entry.id)
    const anchor = union.anchorOf(key)
    if (!anchor) {
      dropped++
      continue
    }
    const root = union.find(key)
    let entity = entities.get(root)
    if (!entity) {
      entity = {
        id: `${entry.kind === 'work' ? 'w' : 'c'}/${refOf(anchor)}`,
        kind: entry.kind,
        layer: SPINE,
        members: [],
      }
      entities.set(root, entity)
    }
    entity.members.push(s)
  }
  for (const root of graph.alone.keys()) {
    const entity = entities.get(root)
    if (!entity) continue
    entity.members = entity.members.flatMap((m) => {
      if (`c/${m.entry.id}` !== entity.id) return [m]
      const { own, rest } = calledAlone(m.entry.names)
      return [
        { ...m, entry: { ...m.entry, names: own } },
        { ...m, form: true, entry: { ...m.entry, names: rest } },
      ]
    })
  }
  return { union, graph, entities, dropped }
}

const own = (s: Staged) => s.source === BANGUMI

const DANBOORU = 'danbooru'

const TMDB = 'tmdb:'

const LINK_YEARS = 2

const LEAST_LATIN = 4

function placeOf(union: Union, id: string): string {
  const self = node('work', id)
  return union.anchorOf(self) === self ? union.find(self) : self
}

function markForms(entities: ReadonlyMap<string, Entity>, forms: Ties): void {
  for (const entity of entities.values()) {
    if (entity.kind !== 'character') continue
    const tags = new Set(entity.members.map((m) => m.entry.id))
    const isForm = ({ entry }: Staged) =>
      entry.id.startsWith(TAG) && outward(forms, entry.id.slice(TAG.length)).some((up) => tags.has(`${TAG}${up}`))
    entity.members = entity.members.map((m) => (isForm(m) ? { ...m, form: true } : m))
  }
}

function calledFirst(names: readonly Name[], titles: readonly string[]): Name[] {
  const inTitles = ({ text }: Name) => titles.some((title) => title.includes(flat(text)))
  const first = new Set(
    ['ja', 'ko', undefined].map((lang) => {
      const own = names.filter((name) => name.lang === lang && CJK.test(name.text))
      return own.find(inTitles) ?? own[0]
    }),
  )
  return names.map((name) => (first.has(name) ? { ...name, kind: 'official' } : name))
}

function parentsOf(union: Union, entities: Map<string, Entity>): Map<string, Set<string>> {
  const parents = new Map<string, Set<string>>()
  for (const [root, entity] of entities) {
    if (entity.kind !== 'work') continue
    for (const m of entity.members) {
      if (!own(m)) continue
      for (const ref of upward(m.entry)) {
        const key = node('work', ref)
        const there = union.has(key) ? union.find(key) : undefined
        if (!there || there === root || !entities.has(there)) continue
        const set = parents.get(root) ?? new Set<string>()
        set.add(there)
        parents.set(root, set)
      }
    }
  }
  return parents
}

function attachEntries(
  union: Union,
  staged: Staged[],
  entities: Map<string, Entity>,
  graph: WorkGraph,
): { attached: number; missed: number; spread: Map<string, Set<string>> } {
  const workNames = namesOfWorks(union, staged)
  const latinWorks = new Map<string, Set<string>>()
  for (const [root, entity] of entities) {
    if (entity.kind !== 'work') continue
    for (const m of entity.members.filter(own)) {
      for (const { text } of m.entry.names) {
        if (japanese(text)) continue
        const key = titleKey(text)
        if (!key) continue
        const set = latinWorks.get(key) ?? new Set<string>()
        set.add(root)
        latinWorks.set(key, set)
      }
    }
  }
  const characterNames = new Map<string, Set<string>>()
  const characterWorks = new Map<string, Set<string>>()
  const neighbours = graph.links
  const remember = (map: Map<string, Set<string>>, key: string, value: string) => {
    const set = map.get(key) ?? new Set<string>()
    set.add(value)
    map.set(key, set)
  }
  const workRoot = (ref: string) => {
    const key = node('work', ref)
    return union.has(key) ? union.find(key) : undefined
  }
  for (const [root, entity] of entities) {
    for (const m of entity.members) {
      if (entity.kind === 'work') continue
      if (own(m)) {
        for (const work of m.entry.works ?? []) {
          const there = workRoot(work)
          if (there) remember(characterWorks, root, there)
        }
      }
      for (const name of m.entry.names) {
        if (name.kind === 'reading' || !japanese(name.text)) continue
        const key = flat(qualifiers(name.text).base)
        if ([...key].length >= 2) remember(characterNames, key, root)
      }
    }
  }
  for (const [root, tags] of graph.alone)
    for (const tag of tags) for (const work of worksUnder(graph, `${TAG}${tag}`)) remember(characterWorks, root, work)
  const family = (root: string) => {
    const out = new Set([root])
    let frontier = [root]
    for (let hop = 0; hop < 2; hop++) {
      const next: string[] = []
      for (const at of frontier)
        for (const other of neighbours.get(at) ?? [])
          if (!out.has(other)) {
            out.add(other)
            next.push(other)
          }
      frontier = next
    }
    return out
  }
  const meant = worksMeant(union, staged, graph)
  const castOf = (entry: Entry): Entity | undefined => {
    const context = new Set((entry.works ?? []).flatMap(meant).flatMap((root) => [...family(root)]))
    if (context.size === 0) return undefined
    const roots = new Set<string>()
    for (const text of entry.link ?? []) for (const root of characterNames.get(flat(text)) ?? []) roots.add(root)
    const inCast = [...roots].filter((root) => [...(characterWorks.get(root) ?? [])].some((work) => context.has(work)))
    return inCast.length === 1 ? entities.get(inCast[0] ?? '') : undefined
  }
  const titlesIn = (tag: string) =>
    [...worksUnder(graph, tag)].flatMap((root) =>
      (entities.get(root)?.members ?? []).flatMap((m) => m.entry.names.map((name) => flat(name.text))),
    )
  const spread = new Map<string, Set<string>>()
  const drawn = new Map(staged.flatMap((s) => (s.source === DANBOORU ? [[s.entry.id, s] as const] : [])))
  const heldBy = (kind: Kind, tag: string): Entity | undefined => {
    if (kind === 'character') {
      const key = node(kind, tag)
      return union.has(key) ? entities.get(union.find(key)) : undefined
    }
    return entities.get(graph.families.get(tag)?.head ?? placeOf(union, tag))
  }
  let attached = 0
  let missed = 0
  for (const s of staged) {
    const { entry } = s
    if (!entry.attach || entry.nature) continue
    if (s.source === AUTHORITY && entry.kind) {
      const { kind } = entry
      const [tag] = entry.refs ?? []
      const held = tag ? heldBy(kind, tag) : undefined
      if (held) held.members.push(s)
      else {
        const named = tag ? (drawn.get(tag) ?? { ...s, entry: { id: tag, kind, attach: true, names: [] } }) : undefined
        entities.set(node(kind, entry.id), {
          id: `${kind === 'work' ? 'w' : 'c'}/${entry.id}`,
          kind,
          layer: SPINE,
          members: named ? [s, named] : [s],
        })
      }
      attached++
      continue
    }
    if (entry.kind === 'character' && entry.link?.length) {
      const found = castOf(entry)
      if (found) {
        found.members.push(s)
        attached++
      } else missed++
      continue
    }
    if (entry.family) {
      const { works, head, reached } = graph.families.get(entry.id) as Family
      const rank = entry.rank === undefined ? {} : { rank: entry.rank }
      const tag: Staged = {
        ...s,
        entry: { id: entry.id, kind: 'work', attach: true, names: [], ...rank },
        popularity: 0,
        below: true,
      }
      for (const root of works) entities.get(root)?.members.push(root === head ? s : tag)
      for (const root of reached) remember(spread, root, entry.id.slice(TAG.length))
      if (works.length > 0) attached++
      else {
        missed++
        const nature = graph.natures.get(entry.id)
        if (nature !== 'term') {
          const at = placeOf(union, entry.id)
          const { members } = entities.get(at) ?? { members: [] }
          const called = { ...s, entry: { ...entry, names: calledFirst(entry.names, titlesIn(entry.id)) } }
          const entity: Entity = { id: `w/${entry.id}`, kind: 'work', layer: SPINE, members: [...members, called] }
          entities.set(at, nature ? { ...entity, nature } : entity)
        }
      }
      continue
    }
    const kinds: Kind[] = entry.kind ? [entry.kind] : ['work', 'character']
    const near = (root: string) => {
      const year = graph.years.get(root)
      return entry.year === undefined || (year !== undefined && Math.abs(year - entry.year) <= LINK_YEARS)
    }
    let target: Entity | undefined
    for (const kind of kinds) {
      for (const ref of entry.refs ?? []) {
        const key = node(kind, ref)
        if (!union.has(key)) continue
        target = entities.get(union.find(key))
        if (target) break
      }
      if (target) break
    }
    const own = entry.kind && node(entry.kind, entry.id)
    if (!target && own && union.has(own) && near(union.find(own))) target = entities.get(union.find(own))
    const targets: Entity[] = target ? [target] : []
    if (!target && entry.link?.length && kinds.includes('work')) {
      const roots = new Set<string>()
      for (const text of entry.link) {
        for (const root of workNames.get(titleName(text)) ?? []) roots.add(root)
        if (!japanese(text)) for (const root of latinWorks.get(titleKey(text)) ?? []) if (near(root)) roots.add(root)
      }
      const media = new Set<Medium | null>(entry.id.startsWith(TMDB) ? ['anime'] : mediaOf(s))
      const fits = (medium: Medium | null) =>
        media.size === 0 || media.has(medium) || (medium === 'vn' && media.has('game'))
      const fitting = [...roots].flatMap((root) => {
        const found = entities.get(root)
        return found && fits(mediumOf(found)) ? [found] : []
      })
      if (fitting.length === 1) targets.push(fitting[0] as Entity)
    }
    for (const found of targets) found.members.push(s)
    if (targets.length > 0) attached++
    else missed++
  }
  return { attached, missed, spread }
}

interface Home {
  tag: string
  posts: number | null
  tier: number
  also: { tag: string; tier: number }[]
}

const TAG = 'danbooru:'

const TAGLESS = 'bangumi-'

function tagsOf(root: string, entity: Entity, union: Union): Map<string, number | null> {
  const tags = new Map<string, number | null>()
  const add = (tag: string, posts: number | null) => {
    const known = tags.get(tag)
    if (!tags.has(tag) || (posts ?? -1) > (known ?? -1)) tags.set(tag, posts)
  }
  for (const m of entity.members) {
    const { entry } = m
    if (entry.id.startsWith(TAG) && (entry.attach || union.find(node(entity.kind, entry.id)) === root)) {
      add(entry.id.slice(TAG.length), entry.rank ?? null)
    }
    for (const ref of entry.refs ?? []) {
      if (ref.startsWith(TAG) && union.find(node(entity.kind, ref)) === root) add(ref.slice(TAG.length), null)
    }
  }
  return tags
}

function drawnBy(tags: ReadonlyMap<string, number | null>, copyrights: Copyrights): Drawn | undefined {
  const most = [...tags].sort((a, b) => (b[1] ?? -1) - (a[1] ?? -1))
  return drawnOf(
    most.map(([tag]) => tag),
    copyrights,
  )
}

interface Lineage {
  above: Ties
  keys: Map<string, FamilyKey>
  lines: Map<string, string[]>
}

function castsOf(
  union: Union,
  entities: ReadonlyMap<string, Entity>,
  { families }: WorkGraph,
  copyrights: Copyrights,
): Map<string, Seat[]> {
  const casts = new Map<string, Seat[]>()
  for (const [root, entity] of entities) {
    if (entity.kind !== 'character') continue
    const drawn = drawnBy(tagsOf(root, entity, union), copyrights)
    const closest = drawn && closestWork(drawn, copyrights.sizes)
    const home = families.has(`${TAG}${closest}`) ? closest : undefined
    const roles = new Map(entity.members.filter(own).flatMap((m) => m.entry.roles ?? []))
    const seats = new Map([...roles].map(([work, role]) => [union.find(node('work', work)), role === 'lead'] as const))
    for (const [at, lead] of seats) casts.set(at, [...(casts.get(at) ?? []), { home, lead }])
  }
  return casts
}

function statedOf(
  union: Union,
  staged: readonly Staged[],
  entities: ReadonlyMap<string, Entity>,
  { families }: WorkGraph,
) {
  const joined = new Map<string, string>()
  for (const [root, { kind, members }] of entities) {
    if (kind === 'work') for (const { entry } of members) joined.set(node('work', entry.id), root)
  }
  const rootOf = (work: string) => joined.get(work) ?? union.find(work)
  const collect = (pairs: readonly (readonly [work: string, tag: string])[]) => {
    const tags = new Map<string, string[]>()
    for (const [work, tag] of pairs) {
      const root = rootOf(work)
      tags.set(root, [...(tags.get(root) ?? []), tag.slice(TAG.length)])
    }
    return (root: string) => tags.get(root) ?? []
  }
  const each = (works: (family: Family) => readonly string[]) =>
    collect([...families].flatMap(([tag, family]) => works(family).map((work) => [work, tag] as const)))
  const written = staged.flatMap(({ source, entry: { refs: [tag] = [], parts = [] } }) =>
    source === AUTHORITY && tag ? parts.map((work) => [node('work', work), tag] as const) : [],
  )
  return {
    told: collect(written),
    said: each(({ parts }) => parts),
    loose: each(({ loose }) => loose),
    rootOf,
  }
}

function namedIn(
  union: Union,
  staged: readonly Staged[],
  entities: ReadonlyMap<string, Entity>,
  { families }: WorkGraph,
): Map<string, Set<string>> {
  const names = new Map<string, Set<string>>()
  for (const { entry } of staged) {
    if (!entry.family) continue
    const { members = [] } = entities.get(families.get(entry.id)?.head ?? placeOf(union, entry.id)) ?? {}
    const texts = [...(entry.link ?? []), ...members.flatMap((m) => m.entry.names.map((name) => name.text))]
    const long = texts.map(flat).filter((name) => CJK.test(name) || name.length >= LEAST_LATIN)
    names.set(entry.id.slice(TAG.length), new Set(long))
  }
  return names
}

function titlesUnder(
  works: Iterable<string>,
  tagged: (root: string) => readonly string[],
  titlesOf: (root: string) => readonly string[],
  above: Ties,
): Map<string, Set<string>> {
  const titles = new Map<string, Set<string>>()
  for (const root of works) {
    const tags = tagged(root)
    for (const tag of [...tags, ...outward(above, ...tags)]) {
      const known = titles.get(tag) ?? new Set<string>()
      for (const title of titlesOf(root)) known.add(flat(title))
      titles.set(tag, known)
    }
  }
  return titles
}

function lineageOf(
  union: Union,
  staged: readonly Staged[],
  entities: Map<string, Entity>,
  graph: WorkGraph,
  copyrights: Copyrights,
): Lineage {
  const { forms } = graph
  const lines = new Map<string, string[]>()
  const line = (root: string, tags: readonly string[], ties: Ties, found: readonly string[] = []) => {
    const up = new Set([...outward(ties, ...tags), ...found.flatMap((tag) => [tag, ...outward(ties, tag)])])
    for (const tag of tags) up.delete(tag)
    if (up.size > 0) lines.set(root, nearestFirst(up, ties))
  }
  const tagged = (root: string) => [...tagsOf(root, entities.get(root) as Entity, union).keys()]
  for (const [root, { kind }] of entities) if (kind === 'character') line(root, tagged(root), forms)
  const casts = castsOf(union, entities, graph, copyrights)
  const works = keyedWorks(union, entities, graph)
  const played = [...works.keys()].map((root) => ({ tags: tagged(root), cast: casts.get(root) ?? [] }))
  const above = castLines(played, graph.above, copyrights)
  const { told, said, loose: linked, rootOf } = statedOf(union, staged, entities, graph)
  const names = namedIn(union, staged, entities, graph)
  const entriesOf = (root: string) => (entities.get(root)?.members ?? []).filter(own).map((m) => m.entry)
  const adult = (root: string) => entriesOf(root).some((entry) => entry.adult)
  const lineOf = (tags: readonly string[]) => [...tags, ...outward(above, ...tags)]
  const tagsHeldBy = (roots: readonly string[]) => new Set(roots.flatMap((root) => lineOf(tagged(root))))
  const held = tagsHeldBy([...works.keys()])
  const grown = tagsHeldBy([...works.keys()].filter(adult))
  const admitted = (root: string, tags: readonly (string | undefined)[]) =>
    tags
      .filter((tag) => tag !== undefined)
      .filter((tag) => !adult(root) || !held.has(tag) || lineOf([tag]).some((at) => grown.has(at)))
  const loose = (root: string) => admitted(root, linked(root))
  const titlesOf = (root: string) =>
    entriesOf(root).flatMap((entry) => entry.names.flatMap(({ text, kind }) => (kind === 'official' ? [text] : [])))
  const startOf = titledUnder(staged, above, titlesUnder(works.keys(), tagged, titlesOf, above))
  const strange = strangersIn(staged, works, tagged, titlesOf, above)
  const kin = () =>
    kinOf(graph, new Set([...works].flatMap(([root, { tag, under, wide }]) => (tag || under || wide ? [root] : []))))
  const near = namedNearby(works, kin(), names, above)
  for (const [root, work] of works) {
    if (work.tag) continue
    const called = titlesOf(root)
    const title = called.map(startOf).find(Boolean)
    const by = (how: Titled['by']) => admitted(root, title?.by === how ? [title.tag] : [])
    const fits = (tag: string) => tag === title?.tag || !strange(root, tag)
    const cast = votedBy(casts.get(root) ?? [], above)
    const voted = cast && [cast, ...outward(above, cast)].find(fits)
    const exact = [...told(root), ...by('own name'), ...admitted(root, [voted])]
    const wide = [...said(root), ...loose(root), ...by('shared name')]
    const hints = [...by('words inside'), ...near(root, called[0] ?? '').filter(fits)]
    Object.assign(work, placeIn({ exact, wide, hints }, above), { hints })
  }
  const place = (seated: ReadonlyMap<string, readonly string[]> = new Map()) => {
    const keys = familyKeysOf(works, kin(), above)
    for (const root of works.keys()) {
      const tags = tagged(root)
      const key = keys.get(root)?.key
      const found = key && !key.startsWith(TAGLESS) ? [key] : []
      const stated = [...told(root), ...said(root), ...(seated.get(root) ?? [])]
      line(root, tags, above, [...found, ...stated, ...(tags.length > 0 ? [] : loose(root))])
    }
    return keys
  }
  place()
  const known = [...works].map(([root, work]) => ({
    root,
    work,
    labels: entriesOf(root).flatMap(({ labels = [] }) => labels.map(flat)),
    under: new Set([...tagged(root), ...(lines.get(root) ?? [])]),
  }))
  const labelled = labelledUnder(known, turned(names), above)
  for (const { root, work, labels, under } of known) {
    if (under.size === 0) work.wide = admitted(root, [labelled(labels)])[0]
  }
  const count = known.filter(({ work, under }) => under.size === 0 && work.wide).length
  console.log(`build: ${count} works nothing else places are under the franchise Bangumi's users label them with`)
  place()
  const sizes = new Map<string, number>()
  const tagsUnder = (root: string) => [...tagged(root), ...(lines.get(root) ?? [])]
  for (const root of works.keys()) for (const tag of tagsUnder(root)) sizes.set(tag, (sizes.get(tag) ?? 0) + 1)
  const series = seriesOf(staged, union, graph, rootOf, (root) => works.has(root) && entriesOf(root).length > 0)
  const { alone, under, tied } = seatSeries(series, tagsUnder, (tag) => sizes.get(tag) ?? 0, above)
  for (const [tag, up] of tied) tie(above, tag, up)
  for (const [root, [key]] of under) {
    const work = works.get(root)
    if (work && !work.tag && !work.under) work.wide ??= key
  }
  const keys = place(under)
  const naming = Map.groupBy(
    staged.filter(({ entry }) => entry.attach && !entry.kind),
    ({ entry }) => entry.refs?.[0],
  )
  for (const { key, from } of series.filter(({ key }) => alone.includes(key))) {
    const [first] = from as [Staged]
    const root = node('work', first.entry.id)
    const members = from.flatMap((s) => [s, ...(naming.get(s.entry.id) ?? [])])
    for (const { entry } of from) union.union(root, node('work', entry.id))
    entities.set(union.find(root), {
      id: `w/${first.entry.id}`,
      kind: 'work',
      layer: SPINE,
      members,
      nature: 'franchise',
    })
    keys.set(union.find(root), { key, tier: 0 })
  }
  console.log(`build: ${alone.length} series with no tag of their own are a franchise of the works Wikidata lists`)
  return { above, keys, lines }
}

function homesOf(
  union: Union,
  entities: Map<string, Entity>,
  parents: ReadonlyMap<string, ReadonlySet<string>>,
  { links, alone }: WorkGraph,
  families: ReadonlyMap<string, number | null>,
  spread: ReadonlyMap<string, ReadonlySet<string>>,
  { above: broader, lines }: Lineage,
  copyrights: Copyrights,
): Map<string, Home> {
  const workRoot = (ref: string) => {
    const key = node('work', ref)
    return union.has(key) ? union.find(key) : undefined
  }
  const workTags = new Map<string, Map<string, number | null>>()
  const posts = new Map<string, number | null>(families)
  const more = (tag: string, count: number | null) => {
    if (!posts.has(tag) || (count ?? -1) > (posts.get(tag) ?? -1)) posts.set(tag, count)
  }
  for (const [root, entity] of entities) {
    if (entity.kind !== 'work') continue
    const tags = tagsOf(root, entity, union)
    if (tags.size === 0) continue
    workTags.set(root, tags)
    for (const [tag, count] of tags) more(tag, count)
  }
  const postsOf = (tag: string) => posts.get(tag) ?? 0
  const direct = new Map<string, string>()
  for (const tag of [...posts.keys()].sort((a, b) => postsOf(b) - postsOf(a) || (a < b ? -1 : 1))) {
    const { base, quals } = qualifiers(tag)
    const key = flat(base)
    if (!key || quals.some((qual) => qual !== 'series')) continue
    const known = direct.get(key)
    if (!known || (qualifiers(known).quals.length > 0 && quals.length === 0)) direct.set(key, tag)
  }
  const above = new Map<string, Map<string, number>>()
  const ownUp = (root: string): Map<string, number> => {
    const found = new Map<string, number>()
    const reach = (tag: string, level: number) => {
      if (level < (found.get(tag) ?? Number.POSITIVE_INFINITY)) found.set(tag, level)
    }
    for (const [at, level] of levelsOf(parents, root)) {
      for (const tag of workTags.get(at)?.keys() ?? []) reach(tag, level)
      for (const tag of spread.get(at) ?? []) reach(tag, level + 1)
      for (const [depth, tag] of (lines.get(at) ?? []).entries()) reach(tag, level + 1 + depth)
    }
    return found
  }
  const titles = new Map<string, Set<string>[]>()
  const titlesOf = (root: string) => {
    let found = titles.get(root)
    if (!found) {
      found = (entities.get(root)?.members ?? []).flatMap((m) =>
        m.entry.attach
          ? []
          : m.entry.names
              .filter(
                (name) =>
                  name.kind === 'main' ||
                  name.kind === 'official' ||
                  (name.kind === 'synonym' && (name.lang === 'en' || name.lang === 'ja-Latn')),
              )
              .map((name) => wordsOf(name.text))
              .filter((words) => words.size > 0),
      )
      titles.set(root, found)
    }
    return found
  }
  const alikeTitles = (a: string, b: string) => titlesOf(a).some((x) => titlesOf(b).some((y) => alike(x, y)))
  const tagsUp = (root: string): Map<string, number> => {
    const known = above.get(root)
    if (known) return known
    const found = ownUp(root)
    if (found.size === 0) {
      for (const other of links.get(root) ?? []) {
        if (!alikeTitles(root, other)) continue
        for (const [tag, level] of ownUp(other)) {
          if (level + 1 < (found.get(tag) ?? Number.POSITIVE_INFINITY)) found.set(tag, level + 1)
        }
      }
    }
    above.set(root, found)
    return found
  }
  const chosen: {
    id: string
    settled: string | undefined
    quals: string[]
    voted: Set<string>
    choice: Choice | undefined
    posts: number | null
    roles: Map<string, number>
    drawn: Drawn | undefined
  }[] = []
  const learning = new Map<string, Map<string, number>>()
  for (const [root, entity] of entities) {
    if (entity.kind !== 'character') continue
    const tagged = [...tagsOf(root, entity, union)].sort((a, b) => (b[1] ?? -1) - (a[1] ?? -1))
    const quals = tagged.flatMap(([tag]) => {
      const found = qualifiers(tag).quals
      const key = found.length === 1 ? flat(found[0] ?? '') : ''
      return key ? [key] : []
    })
    const works = new Set<string>()
    const roles = new Map<string, number>()
    for (const m of entity.members) {
      if (!own(m)) continue
      for (const ref of m.entry.works ?? []) {
        const there = workRoot(ref)
        if (there) works.add(there)
      }
      for (const [ref, role] of m.entry.roles ?? []) {
        const there = workRoot(ref)
        if (!there) continue
        works.add(there)
        roles.set(there, Math.min(roles.get(there) ?? ROLES.length, ROLES.indexOf(role)))
      }
    }
    const best = tagged.find(([, count]) => count !== null)?.[1] ?? null
    const appearances: Appearance[] = [...works].map((work) => ({
      weight: weightOf(roles.get(work)),
      tags: tagsUp(work),
    }))
    const fits = (tag: string) => {
      const count = posts.get(tag)
      return best === null || count === null || count === undefined || count >= FLOOR * best
    }
    const choice = chosenOf(appearances, fits, postsOf)
    const drawn = drawnBy(new Map(tagged), copyrights)
    const settled = alone.get(root)?.[0]
    if (quals.length === 0 && !choice && !drawn && !settled) continue
    const voted = new Set(appearances.flatMap((appearance) => [...appearance.tags.keys()]))
    chosen.push({ id: entity.id, settled, quals, voted, choice, posts: best, roles, drawn })
    const qual = quals[0]
    const found = choice?.tag
    if (qual && found) {
      const tags = learning.get(qual) ?? new Map<string, number>()
      tags.set(found, (tags.get(found) ?? 0) + 1)
      learning.set(qual, tags)
    }
  }
  const learned = learnedOf(learning)
  const collected = new Map<string, number>()
  const heads = new Map<string, number>()
  const ownHeads = new Map<string, number>()
  const raise = (peaks: Map<string, number>, tags: Iterable<string>, count: number) => {
    for (const tag of tags) peaks.set(tag, Math.max(peaks.get(tag) ?? 0, count))
  }
  for (const [root, entity] of entities) {
    if (entity.kind !== 'work') continue
    const count = Math.max(0, ...entity.members.filter(own).map((m) => m.entry.rank ?? 0))
    collected.set(root, count)
    raise(heads, tagsUp(root).keys(), count)
    if (count > 0) raise(ownHeads, workTags.get(root)?.keys() ?? [], count)
  }
  const homes = new Map<string, Home>()
  const seated: { id: string; posts: number | null; spots: Spot[] }[] = []
  for (const { id, settled, quals, voted, choice, posts: count, roles, drawn } of chosen) {
    const named = quals.map((qual) => direct.get(qual)).find(Boolean)
    const taught = quals
      .map((qual) => learned.get(qual))
      .find((tag) => tag !== undefined && (voted.size === 0 || voted.has(tag)))
    const closest = drawn && closestWork(drawn, copyrights.sizes, (at) => outward(broader, at))
    const tag = closest ?? settled ?? homeOf(choice, named, taught)
    if (!tag) continue
    const tierIn = (at: string) => {
      const size = (work: string) => (tagsUp(work).has(at) ? (collected.get(work) ?? 0) : undefined)
      const head = ownHeads.get(at)
      return tierOf(roles, size, head ?? heads.get(at) ?? 0, head === undefined)
    }
    const line = [tag, ...outward(broader, tag)]
    const best = Math.min(...line.map(tierIn))
    const mostly = drawn ? majorsOf(drawn) : []
    const shares = new Map(drawn?.works)
    const hereIn = (at: string) =>
      drawn && mostly.includes(at) ? ((count ?? 0) * (shares.get(at) ?? 0)) / drawn.posts : 0
    const homes = new Set([...line, ...(drawn ? ownersOf(drawn, tag) : [])])
    const spots = [...homes.union(new Set(mostly))].map((at) => {
      const own = tierIn(at)
      const guest = !homes.has(at)
      const share = drawn ? shareOf(drawn, at, copyrights.sizes) : 0
      return { tag: at, own, line: line.includes(at) ? best : own, posts: count ?? 0, here: hereIn(at), share, guest }
    })
    seated.push({ id, posts: count, spots })
  }
  const tierAt = settledTiers(seated.flatMap(({ spots }) => spots))
  for (const { id, posts: count, spots } of seated) {
    const [home, ...also] = spots.map((spot) => ({ tag: spot.tag, tier: tierAt(spot) }))
    if (home) homes.set(id, { ...home, posts: count, also })
  }
  return homes
}

interface Row {
  entity: string
  text: string
  flat: string
  lang: string | null
  kind: NameKind
  source: string
  qual: string | null
  variant: boolean
  support: number
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

const ADDRESS = /^https?:\/\//i

function langIn(lang: string | null, text: string): string | null {
  if (lang === null || lang === 'ja' || lang === 'ko' || lang === 'zh' || lang.startsWith('zh-')) return lang
  if (!CJK.test(text)) return lang
  if (/\p{Script=Hangul}/u.test(text)) return 'ko'
  return /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? 'ja' : null
}

export function namesOf(entity: Entity, layer: Layer, titles: Map<string, Set<string>>): Row[] {
  const rows: Row[] = []
  const seen = new Set<string>()
  const push = (name: Name, source: string, qual: string | null, unlikely?: boolean) => {
    const text = name.text.normalize('NFC').trim()
    if (!text || ADDRESS.test(text)) return
    const lang = langIn(name.lang ?? null, text)
    const key = `${text}\u0000${lang ?? ''}\u0000${name.kind}`
    if (seen.has(key)) return
    seen.add(key)
    const variant = unlikely === true || (qual !== null && !titles.has(titleKey(qual)))
    rows.push({ entity: entity.id, text, flat: flat(text), lang, kind: name.kind, source, qual, variant, support: 0 })
  }
  const called = new Set(
    entity.members.flatMap((m) => (m.form ? [] : m.entry.names.map((name) => spokenAs(qualifiers(name.text).base)))),
  )
  for (const m of entity.members) {
    if (m.layer !== layer) continue
    for (const said of m.entry.names) {
      const { base, quals } = qualifiers(said.text)
      const name: Name =
        m.form && said.kind === 'main' && !called.has(spokenAs(base)) ? { ...said, kind: 'synonym' } : said
      push(name, m.source, null)
      if (quals.length > 0 && base) push({ ...name, text: base }, m.source, quals.join(' '))
      const japaneseName = name.lang === undefined || langIn(name.lang, name.text) === 'ja'
      if ((name.kind === 'reading' || japaneseName) && isKana(name.text)) {
        for (const form of hangulForms(name.text)) {
          push({ text: form.text, lang: 'ko', kind: 'generated' }, m.source, null, !form.preferred || m.form)
        }
        const romaji = kanaToRomaji(name.text)
        if (romaji) push({ text: romaji, lang: 'ja-Latn', kind: 'generated' }, m.source, null, m.form)
      }
    }
  }
  const backers = new Map<string, Set<string>>()
  for (const row of rows) {
    const set = backers.get(row.flat) ?? new Set<string>()
    set.add(row.source)
    backers.set(row.flat, set)
  }
  for (const row of rows) row.support = backers.get(row.flat)?.size ?? 1
  return rows
}

const KIND_ORDER: Record<NameKind, number> = {
  main: 0,
  official: 0,
  synonym: 1,
  short: 2,
  reading: 3,
  redirect: 4,
  section: 5,
  generated: 6,
}

const SOURCE_ORDER = ['wikidata', 'anidb', 'vndb', 'aod', 'bangumi', 'kowiki', 'anissia', 'danbooru']

function spokenAs(text: string): string {
  return CJK.test(text) ? flat(text) : latinKey(text)
}

function backersOf(entity: Entity): Map<string, number> {
  const sets = new Map<string, Set<string>>()
  for (const m of entity.members) {
    if (m.form) continue
    for (const name of m.entry.names) {
      const key = spokenAs(name.text)
      const set = sets.get(key) ?? new Set<string>()
      set.add(m.source)
      sets.set(key, set)
    }
  }
  return new Map([...sets].map(([key, set]) => [key, set.size]))
}

function written(lang: string, text: string): boolean {
  if (lang === 'ja') return true
  if (lang === 'ko') return /\p{Script=Hangul}/u.test(text)
  if (lang === 'zh' || lang.startsWith('zh-')) return /\p{Script=Han}/u.test(text)
  return !CJK.test(text)
}

function ahead(a: readonly number[], b: readonly number[]): boolean {
  for (let at = 0; at < a.length; at++) if (a[at] !== b[at]) return (a[at] ?? 0) < (b[at] ?? 0)
  return false
}

function wordsIn(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

function titleWordsOf(entity: Entity): Set<string> {
  const words = new Set<string>()
  for (const m of entity.members) {
    if (!m.entry.id.startsWith(TAG)) continue
    const { base, quals } = qualifiers(m.entry.id.slice(TAG.length))
    const own = new Set(wordsIn(base))
    for (const qual of quals) for (const word of wordsIn(qual)) if (!own.has(word)) words.add(word)
  }
  return words
}

function topTagOf(entity: Entity): string | undefined {
  const tagged = entity.members.filter((m) => m.entry.id.startsWith(TAG))
  const top = tagged.sort((a, b) => (b.entry.rank ?? 0) - (a.entry.rank ?? 0))[0]
  const base = top && qualifiers(top.entry.id.slice(TAG.length).replace(/_/g, ' ')).base
  return base && /\s/.test(base) ? spokenAs(base) : undefined
}

function bestOf(
  rows: Row[],
  backers: ReadonlyMap<string, number>,
  titled: ReadonlySet<string>,
  top: string | undefined,
): Map<string, { row: Row; key: number[] }> {
  const out = new Map<string, { row: Row; key: number[] }>()
  rows.forEach((row, at) => {
    if (!row.lang || row.qual !== null || row.variant || !written(row.lang, row.text)) return
    const source = SOURCE_ORDER.indexOf(row.source)
    const spoken = spokenAs(row.text)
    const key = [
      spoken === top ? 0 : 1,
      KIND_ORDER[row.kind],
      Number(row.text.includes('(') || wordsIn(row.text).some((word) => titled.has(word))),
      -(backers.get(spoken) ?? 1),
      row.kind === 'official' ? 0 : 1,
      source < 0 ? SOURCE_ORDER.length : source,
      at,
    ]
    const known = out.get(row.lang)
    if (!known || ahead(key, known.key)) out.set(row.lang, { row, key })
  })
  return out
}

function preferencesOf(entity: Entity, named: ReadonlyMap<Layer, Row[]>): Map<Row, number> {
  const backers = backersOf(entity)
  const titled = entity.kind === 'character' ? titleWordsOf(entity) : new Set<string>()
  const top = entity.kind === 'character' ? topTagOf(entity) : undefined
  const bests = [...named.values()].map((rows) => bestOf(rows, backers, titled, top))
  const out = new Map<Row, number>()
  for (const best of bests) {
    for (const [lang, { row, key }] of best) {
      out.set(row, bests.filter((other) => other !== best && ahead(other.get(lang)?.key ?? [Infinity], key)).length)
    }
  }
  return out
}

function mediumOf(entity: Entity): Medium | null {
  if (entity.kind !== 'work') return null
  const found = new Set(entity.members.filter(own).flatMap(mediaOf))
  const medium = MEDIUM_ORDER.find((at) => found.has(at)) ?? null
  if (medium === 'game' && entity.members.some((m) => mediaOf(m).includes('vn'))) return 'vn'
  return medium
}

export function genresFrom(said: readonly GameGenre[], listed: boolean): Genre[] {
  return [
    ...(said.includes('rhythm') ? (['rhythm'] as const) : []),
    ...(listed && (said.includes('adventure') || said.length === 0) ? (['vn'] as const) : []),
  ]
}

function genresOf(entity: Entity): Genre[] {
  const spine = entity.members.find(own)?.entry
  if (spine?.type !== 'GAME') return []
  return genresFrom(
    spine.genres ?? [],
    entity.members.some((m) => mediaOf(m).includes('vn')),
  )
}

function keyedWorks(union: Union, entities: ReadonlyMap<string, Entity>, graph: WorkGraph): Map<string, KeyedWork> {
  const works = new Map<string, KeyedWork>()
  for (const [root, entity] of entities) {
    if (entity.kind !== 'work') continue
    const titled = new Set(entity.members.filter(own).flatMap(ownTitles))
    const named = (tag: string) => Number(titled.has(tagTitle(`${TAG}${tag}`)))
    const [best] = [...tagsOf(root, entity, union)].sort(
      ([a, x], [b, y]) => named(b) - named(a) || (y ?? -1) - (x ?? -1) || (a < b ? -1 : 1),
    )
    works.set(root, {
      key: keyOf(entity.id.slice('w/'.length)),
      year: graph.years.get(root),
      rank: entity.members.find(own)?.entry.rank ?? 0,
      tag: best?.[0],
      posts: best?.[1] ?? 0,
    })
  }
  return works
}

interface Peak {
  popularity: number
  year: number
  since: number
  origin: string[]
}

const NO_PEAK: Peak = {
  popularity: 0,
  year: Number.POSITIVE_INFINITY,
  since: Number.POSITIVE_INFINITY,
  origin: [],
}

function peaksOf(
  entities: ReadonlyMap<string, Entity>,
  graph: WorkGraph,
  lines: ReadonlyMap<string, readonly string[]>,
): Map<string, Peak> {
  const peaks = new Map<string, Peak>()
  for (const [root, line] of lines) {
    if (entities.get(root)?.kind !== 'work') continue
    const members = entities.get(root)?.members ?? []
    const popularity = Math.max(0, ...members.filter(own).map((m) => m.popularity))
    const origin = members.flatMap((m) => m.entry.origin ?? [])
    const year = graph.years.get(root) ?? Number.POSITIVE_INFINITY
    for (const tag of line) {
      const known = peaks.get(tag) ?? NO_PEAK
      const eldest = origin.length > 0 && (known.origin.length === 0 || year < known.since)
      peaks.set(tag, {
        popularity: Math.max(known.popularity, popularity),
        year: Math.min(known.year, year),
        since: eldest ? year : known.since,
        origin: eldest ? origin : known.origin,
      })
    }
  }
  return peaks
}

function homesInFamilies(
  union: Union,
  entities: ReadonlyMap<string, Entity>,
  keys: ReadonlyMap<string, FamilyKey>,
  homes: Map<string, Home>,
): number {
  const rootOf = (ref: string) => {
    const key = node('work', ref)
    return union.has(key) ? union.find(key) : undefined
  }
  const collected = (root: string) => entities.get(root)?.members.find(own)?.entry.rank ?? 0
  let added = 0
  for (const entity of entities.values()) {
    if (entity.kind !== 'character' || homes.has(entity.id)) continue
    const places = new Map<string, number>()
    for (const m of entity.members.filter(own)) {
      for (const work of m.entry.works ?? []) {
        const root = rootOf(work)
        if (root && !places.has(root)) places.set(root, ROLES.length - 1)
      }
      for (const [work, role] of m.entry.roles ?? []) {
        const root = rootOf(work)
        if (root) places.set(root, Math.min(places.get(root) ?? ROLES.length, ROLES.indexOf(role)))
      }
    }
    const [best] = [...places].sort(([a, x], [b, y]) => x - y || collected(b) - collected(a) || (a < b ? -1 : 1))
    if (!best) continue
    const key = keys.get(best[0])?.key
    if (!key?.startsWith(TAGLESS)) continue
    homes.set(entity.id, { tag: key, posts: null, tier: best[1], also: [] })
    added++
  }
  return added
}

export function partsOf(text: string): string[] {
  const tokens = qualifiers(text)
    .base.split(/[\s・·_=＝]+/)
    .map(partKey)
    .filter((token) => [...token].length >= 2)
  return tokens.length >= 2 ? [...new Set(tokens)] : []
}

export function schema(db: Database): void {
  db.run('PRAGMA journal_mode = OFF')
  db.run('PRAGMA synchronous = OFF')
  db.run('PRAGMA cache_size = -262144')
  db.run('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  db.run(
    'CREATE TABLE entities (id TEXT PRIMARY KEY, kind TEXT NOT NULL, medium TEXT, type TEXT, year INTEGER, origin TEXT, genres TEXT, nature TEXT)',
  )
  db.run('CREATE TABLE families (entity TEXT PRIMARY KEY, key TEXT NOT NULL, tier INTEGER NOT NULL)')
  db.run(
    'CREATE TABLE refs (entity TEXT NOT NULL, ref TEXT NOT NULL, rank REAL, tier INTEGER NOT NULL, own INTEGER NOT NULL)',
  )
  db.run('CREATE TABLE lineage (entity TEXT NOT NULL, tag TEXT NOT NULL, depth INTEGER NOT NULL)')
  db.run(
    'CREATE TABLE names (rowid INTEGER PRIMARY KEY, entity TEXT NOT NULL, ekind TEXT NOT NULL, text TEXT NOT NULL, lang TEXT, kind TEXT NOT NULL, source TEXT NOT NULL, flat TEXT NOT NULL, latin TEXT NOT NULL, qual TEXT, variant INTEGER NOT NULL, support INTEGER NOT NULL, pref INTEGER)',
  )
  db.run('CREATE TABLE sounds (name INTEGER NOT NULL, entity TEXT NOT NULL, key TEXT NOT NULL)')
  db.run('CREATE TABLE parts (name INTEGER NOT NULL, entity TEXT NOT NULL, part TEXT NOT NULL)')
  db.run('CREATE TABLE initials (name INTEGER NOT NULL, entity TEXT NOT NULL, key TEXT NOT NULL)')
  db.run('CREATE TABLE works (character TEXT NOT NULL, work TEXT NOT NULL)')
  db.run('CREATE TABLE related (work TEXT NOT NULL, other TEXT NOT NULL)')
  db.run('CREATE TABLE ranks (entity TEXT PRIMARY KEY, rank REAL NOT NULL)')
  db.run('CREATE TABLE adults (entity TEXT PRIMARY KEY)')
  db.run('CREATE TABLE homes (entity TEXT PRIMARY KEY, tag TEXT NOT NULL, posts INTEGER, tier INTEGER NOT NULL)')
  db.run('CREATE TABLE copyrights (entity TEXT NOT NULL, tag TEXT NOT NULL, tier INTEGER NOT NULL)')
}

export function indexes(db: Database): void {
  db.run("CREATE VIRTUAL TABLE names_fts USING fts5(flat, content='names', content_rowid='rowid', tokenize='trigram')")
  db.run("INSERT INTO names_fts(names_fts) VALUES ('rebuild')")
  db.run('CREATE INDEX names_flat ON names (flat)')
  db.run('CREATE INDEX names_latin ON names (latin)')
  db.run('CREATE INDEX names_entity ON names (entity)')
  db.run('CREATE INDEX sounds_key ON sounds (key)')
  db.run('CREATE INDEX parts_part ON parts (part)')
  db.run('CREATE INDEX initials_key ON initials (key)')
  db.run('CREATE INDEX refs_ref ON refs (ref)')
  db.run('CREATE INDEX refs_entity ON refs (entity)')
  db.run('CREATE INDEX lineage_entity ON lineage (entity)')
  db.run('CREATE INDEX copyrights_entity ON copyrights (entity)')
  db.run('CREATE INDEX works_character ON works (character)')
  db.run('CREATE INDEX works_work ON works (work)')
  db.run('CREATE INDEX related_work ON related (work)')
  db.run('ANALYZE')
}

const ownTitles = (m: Staged) => m.entry.names.map((name) => flat(name.text))

export function adultCharactersOf(
  entities: Iterable<{ id: string; kind: Kind; members: readonly { entry: Entry }[] }>,
  resolve: (work: string) => string | undefined,
  adult: ReadonlySet<string>,
): Set<string> {
  const out = new Set<string>()
  for (const entity of entities) {
    if (entity.kind !== 'character') continue
    const works = new Set(entity.members.flatMap((m) => (m.entry.works ?? []).flatMap((work) => resolve(work) ?? [])))
    if (works.size > 0 && [...works].every((work) => adult.has(work))) out.add(entity.id)
  }
  return out
}

export function adultTagsOf(
  works: Iterable<readonly [work: string, tags: readonly string[]]>,
  adult: ReadonlySet<string>,
): Set<string> {
  const grown = new Set<string>()
  const plain = new Set<string>()
  for (const [work, tags] of works) for (const tag of tags) (adult.has(work) ? grown : plain).add(tag)
  return grown.difference(plain)
}

export async function build(): Promise<void> {
  const started = performance.now()
  const { all: staged, sources } = await readAll()
  const copyrights = renamed(await readCopyrights(), staged)
  const { union, graph, entities, dropped } = resolveEntities(staged, copyrights)
  const { titles } = graph
  const { attached, missed, spread } = attachEntries(union, staged, entities, graph)
  markForms(entities, graph.forms)
  const parents = parentsOf(union, entities)
  console.log(
    `build: ${entities.size} entities from Bangumi, ${dropped} entries of other sources reached none; ${attached} attach entries placed, ${missed} found no entity`,
  )
  const families = new Map<string, number | null>()
  for (const s of staged) if (s.entry.family) families.set(s.entry.id.slice(TAG.length), s.entry.rank ?? null)
  const lineage = lineageOf(union, staged, entities, graph, copyrights)
  const { keys, lines } = lineage
  const homes = homesOf(union, entities, parents, graph, families, spread, lineage, copyrights)
  for (const entity of entities.values()) {
    const home = entity.members.find((m) => m.source === AUTHORITY)?.entry.home
    if (home && !homes.has(entity.id)) homes.set(entity.id, { tag: home, posts: null, tier: 0, also: [] })
  }
  console.log(`build: ${homes.size} characters have a home tag`)
  const familyHomes = homesInFamilies(union, entities, keys, homes)
  console.log(`build: ${keys.size} works with no tag of their own have a family, ${familyHomes} characters their home`)
  const adultWorks = new Set<string>()
  for (const entity of entities.values()) {
    if (entity.kind !== 'work') continue
    const vn = genresOf(entity).includes('vn')
    if (entity.members.some((m) => (own(m) || (vn && m.source === 'vndb')) && m.entry.adult)) adultWorks.add(entity.id)
  }
  const lined = [...lines].flatMap(([root, tags]) => {
    const { id, kind, members } = entities.get(root) as Entity
    return kind === 'work' && members.some(own) ? [[id, tags] as const] : []
  })
  const adultTags = adultTagsOf(lined, adultWorks)
  for (const { id, kind, members } of entities.values()) {
    if (kind === 'work' && !members.some(own) && adultTags.has(keyOf(id.slice('w/'.length)))) adultWorks.add(id)
  }
  const peaks = peaksOf(entities, graph, lines)
  console.log(
    `build: ${lines.size} works and characters are under a broader tag, ${peaks.size} tags have works under them`,
  )
  const byRoot = new Map<string, string>()
  for (const [root, entity] of entities) byRoot.set(root, entity.id)
  const resolve = (kind: Kind, ref: string): string | undefined => {
    const key = node(kind, ref)
    return union.has(key) ? byRoot.get(union.find(key)) : undefined
  }
  await mkdir(DIST, { recursive: true })
  const notes = new Map(await licenses(sources))
  const adultCharacters = adultCharactersOf(
    [...entities.values()].map((entity) => ({ ...entity, members: entity.members.filter(own) })),
    (work) => resolve('work', work),
    adultWorks,
  )
  const adultHomes = adultTagsOf(
    [...entities].flatMap(([root, entity]) =>
      entity.kind === 'work' && entity.members.some(own)
        ? [[entity.id, [...tagsOf(root, entity, union).keys(), ...(lines.get(root) ?? [])]] as const]
        : [],
    ),
    adultWorks,
  )
  for (const root of graph.alone.keys()) {
    const { id = '' } = entities.get(root) ?? {}
    if (adultHomes.has(homes.get(id)?.tag ?? '')) adultCharacters.add(id)
  }
  const outs: Out[] = []
  for (const layer of LAYERS) {
    const path = join(DIST, `${layer}.sqlite`)
    await rm(path, { force: true })
    const db = new Database(path, { create: true })
    schema(db)
    outs.push({ layer, path, db, insert: statementsOf(db), names: 0 })
    db.run('BEGIN')
  }
  const write = (out: Out, root: string, entity: Entity, rows: Row[], prefs: ReadonlyMap<Row, number>) => {
    const { layer, insert } = out
    const alone = graph.alone.has(root)
    const peak = alone || entity.members.some(own) ? undefined : peaks.get(keyOf(entity.id.slice('w/'.length)))
    if (entity.layer === layer) {
      const spine = entity.members.find(own)?.entry
      const dated = entity.members.find((m) => m.entry.year)?.entry.year ?? Number.POSITIVE_INFINITY
      const since = Math.min(dated, peak?.year ?? Number.POSITIVE_INFINITY)
      const origin = [...new Set([...(peak?.origin ?? []), ...entity.members.flatMap((m) => m.entry.origin ?? [])])]
      const medium = mediumOf(entity)
      const genres = genresOf(entity)
      insert.entity.run(
        entity.id,
        entity.kind,
        medium === 'vn' ? 'game' : medium,
        spine?.type ?? null,
        spine?.year ?? (Number.isFinite(since) ? since : null),
        origin.length > 0 ? origin.join(' ') : null,
        genres.length > 0 ? genres.join(' ') : null,
        entity.nature ?? (peak ? 'franchise' : null),
      )
      const family = keys.get(root)
      if (family) insert.family.run(entity.id, family.key, family.tier)
      for (const [depth, tag] of (lines.get(root) ?? []).entries()) insert.line.run(entity.id, tag, depth)
    }
    const refs = new Map<string, number | null>()
    const heads = new Set<string>()
    let best = entity.layer === layer ? (peak?.popularity ?? 0) : 0
    const works = new Set<string>()
    const related = new Set<string>()
    for (const m of entity.members) {
      if (m.layer !== layer) continue
      refs.set(m.entry.id, Math.max(refs.get(m.entry.id) ?? 0, m.entry.rank ?? 0) || null)
      if (!m.below) heads.add(m.entry.id)
      for (const ref of m.entry.refs ?? []) {
        if (union.find(node(entity.kind, ref)) === root && !refs.has(ref)) refs.set(ref, null)
      }
      if (!own(m) && !alone) continue
      if (m.popularity > 0) best = Math.max(best, m.popularity)
      for (const work of m.entry.works ?? []) {
        const id = resolve('work', work)
        if (id) works.add(id)
      }
      for (const other of tiesOf(m.entry)) {
        const id = resolve('work', other)
        if (id && id !== entity.id) related.add(id)
      }
    }
    const titled =
      entity.kind === 'work' && entity.members.some(own)
        ? new Set(entity.members.filter(own).flatMap(ownTitles))
        : undefined
    for (const [ref, rank] of refs) {
      const named = !titled || !ref.startsWith(TAG) || titled.has(tagTitle(ref))
      insert.ref.run(entity.id, ref, rank, heads.has(ref) ? 0 : 1, named ? 1 : 0)
    }
    if (best > 0) insert.rank.run(entity.id, best)
    for (const work of works) insert.work.run(entity.id, work)
    if (entity.layer === layer && (entity.kind === 'work' ? adultWorks : adultCharacters).has(entity.id)) {
      insert.adult.run(entity.id)
    }
    for (const other of related) {
      insert.related.run(entity.id, other)
      insert.related.run(other, entity.id)
    }
    for (const row of rows) {
      const { lastInsertRowid: name } = insert.name.run(
        row.entity,
        entity.kind,
        row.text,
        row.lang,
        row.kind,
        row.source,
        row.flat,
        latinKey(row.text),
        row.qual,
        row.variant ? 1 : 0,
        row.support,
        prefs.get(row) ?? null,
      )
      out.names++
      const base = qualifiers(row.text).base
      for (const key of soundKeys(base)) insert.sound.run(name, row.entity, key)
      for (const part of partsOf(row.text)) insert.part.run(name, row.entity, part)
      const key = initials(base)
      if ([...key].length >= 2) insert.initials.run(name, row.entity, key)
    }
  }
  for (const [root, entity] of entities) {
    const named = new Map(
      [...new Set(entity.members.map((m) => m.layer))].map((layer) => [layer, namesOf(entity, layer, titles)]),
    )
    const prefs = preferencesOf(entity, named)
    for (const out of outs) write(out, root, entity, named.get(out.layer) ?? [], prefs)
  }
  for (const { layer, path, db, insert, names } of outs) {
    if (layer === SPINE) {
      for (const [id, home] of homes) {
        insert.home.run(id, home.tag, home.posts, home.tier)
        for (const { tag, tier } of home.also) insert.copyright.run(id, tag, tier)
      }
    }
    const meta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
    meta.run('layer', layer)
    meta.run('built', new Date().toISOString())
    meta.run('sources', (notes.get(layer) ?? []).join('\n'))
    db.run('COMMIT')
    indexes(db)
    db.close()
    console.log(`build: ${layer}.sqlite ${names} names, ${(Bun.file(path).size / 1e6).toFixed(1)} MB`)
  }
  console.log(`build: done in ${((performance.now() - started) / 1000).toFixed(1)} s`)
}

interface Out {
  layer: Layer
  path: string
  db: Database
  insert: ReturnType<typeof statementsOf>
  names: number
}

function statementsOf(db: Database) {
  return {
    entity: db.prepare(
      'INSERT INTO entities (id, kind, medium, type, year, origin, genres, nature) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ),
    family: db.prepare('INSERT INTO families (entity, key, tier) VALUES (?, ?, ?)'),
    line: db.prepare('INSERT INTO lineage (entity, tag, depth) VALUES (?, ?, ?)'),
    ref: db.prepare('INSERT INTO refs (entity, ref, rank, tier, own) VALUES (?, ?, ?, ?, ?)'),
    name: db.prepare(
      'INSERT INTO names (entity, ekind, text, lang, kind, source, flat, latin, qual, variant, support, pref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ),
    sound: db.prepare('INSERT INTO sounds (name, entity, key) VALUES (?, ?, ?)'),
    part: db.prepare('INSERT INTO parts (name, entity, part) VALUES (?, ?, ?)'),
    initials: db.prepare('INSERT INTO initials (name, entity, key) VALUES (?, ?, ?)'),
    work: db.prepare('INSERT INTO works (character, work) VALUES (?, ?)'),
    related: db.prepare('INSERT INTO related (work, other) VALUES (?, ?)'),
    rank: db.prepare('INSERT INTO ranks (entity, rank) VALUES (?, ?)'),
    adult: db.prepare('INSERT INTO adults (entity) VALUES (?)'),
    home: db.prepare('INSERT INTO homes (entity, tag, posts, tier) VALUES (?, ?, ?, ?)'),
    copyright: db.prepare('INSERT INTO copyrights (entity, tag, tier) VALUES (?, ?, ?)'),
  }
}
