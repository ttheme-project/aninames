import type { Staged } from './build.ts'
import { type Copyrights, containersOf, ownedBy, surely } from './copyrights.ts'
import { qualifiers } from './text.ts'

const TAG = 'danbooru:'

const LEAST_CAST = 2

const LABELLED = 0.8

const SERIES = 'wikidata'

export type Ties = ReadonlyMap<string, ReadonlySet<string>>

export function keyOf(ref: string): string {
  return ref.startsWith(TAG) ? ref.slice(TAG.length) : ref.replace(':', '-')
}

export function refOfKey(key: string): string {
  return key.startsWith(`${SERIES}-Q`) ? key.replace('-', ':') : `${TAG}${key}`
}

export const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export function nearestFirst(tags: Iterable<string>, ties: Ties): string[] {
  const below = new Map([...tags].map((tag) => [tag, 0]))
  const count = (tag: string, by: number) => {
    for (const up of ties.get(tag) ?? []) if (below.has(up)) below.set(up, (below.get(up) ?? 0) + by)
  }
  for (const tag of below.keys()) count(tag, 1)
  const free = () => {
    for (const [tag, left] of below) if (left === 0) return tag
    return below.keys().next().value
  }
  const out: string[] = []
  for (let next = free(); next !== undefined; next = free()) {
    below.delete(next)
    count(next, -1)
    out.push(next)
  }
  return out
}

export function outward(ties: Ties, ...from: string[]): string[] {
  const seen = new Set(from)
  for (let frontier = from; frontier.length > 0; ) {
    const next = frontier.flatMap((at) => [...(ties.get(at) ?? [])]).filter((at) => !seen.has(at))
    frontier = [...new Set(next)].sort(byText)
    for (const at of frontier) seen.add(at)
  }
  return nearestFirst(seen, ties).filter((at) => !from.includes(at))
}

export function turned(ties: Ties): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const [at, others] of ties) {
    for (const other of others) out.set(other, (out.get(other) ?? new Set<string>()).add(at))
  }
  return out
}

export function tie(above: Map<string, Set<string>>, tag: string, up: string): void {
  if (tag === up || outward(above, tag).includes(up) || outward(above, up).includes(tag)) return
  above.set(tag, (above.get(tag) ?? new Set<string>()).add(up))
}

export function linesOf(staged: readonly Staged[], copyrights: Copyrights): Map<string, Set<string>> {
  const tags = staged
    .flatMap(({ entry }) => (entry.family ? [entry] : []))
    .sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0) || byText(a.id, b.id))
  const known = new Set(tags.map(({ id }) => id.slice(TAG.length)))
  const above = new Map<string, Set<string>>()
  for (const { id, within } of tags) {
    for (const up of within ?? [])
      if (known.has(up.slice(TAG.length))) tie(above, id.slice(TAG.length), up.slice(TAG.length))
  }
  for (const tag of known) for (const up of containersOf(tag, copyrights)) if (known.has(up)) tie(above, tag, up)
  for (const [tag, up] of ownedBy([...known], copyrights)) tie(above, tag, up)
  return above
}

export function formsOf(staged: readonly Staged[]): Map<string, Set<string>> {
  const forms = new Map<string, Set<string>>()
  for (const { source, entry } of staged) {
    if (source !== 'danbooru' || entry.kind !== 'character' || !entry.within) continue
    forms.set(entry.id.slice(TAG.length), new Set(entry.within.map((up) => up.slice(TAG.length))))
  }
  return forms
}

export interface Claim {
  works: readonly string[]
  below: readonly string[]
  lent: ReadonlySet<string>
}

export function standing(
  { works, below, lent }: Claim,
  year: (work: string) => number,
  collected: (work: string) => number,
): string[] {
  const all = [...new Set([...works, ...below])]
  if (all.length < 2) return [...works]
  const own = works.filter((work) => !lent.has(work))
  const first = Math.min(...all.map(year))
  const most = Math.max(...all.map(collected))
  const stands = (work: string) => (Number.isFinite(first) && year(work) === first) || collected(work) === most
  return own.some(stands) ? own : []
}

export function narrowest(tags: readonly string[], above: Ties): string | undefined {
  return tags.find((tag) => !tags.some((other) => outward(above, other).includes(tag)))
}

const ROMAN: Readonly<Record<string, number>> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
  xi: 11,
  xii: 12,
  xiii: 13,
  xiv: 14,
  xv: 15,
  xvi: 16,
}

const DIGITS = /(?<![\da-z])\d{1,2}(?![\da-z])/g

const NUMERALS = /(?<![\da-z])(?:\d{1,2}|[ivx]+)(?![\da-z])/g

const spelled = (text: string) => text.normalize('NFKC').toLowerCase()

export function otherNumber(tag: string, titles: readonly string[]): boolean {
  const last = spelled(qualifiers(tag.replace(/_/g, ' ')).base).match(/\s(\d{1,2}|[ivx]+)$/)?.[1] ?? ''
  const roman = ROMAN[last]
  const own = roman ?? Number(last)
  if (!own) return false
  const words = titles.flatMap((title) => spelled(title).match(roman ? NUMERALS : DIGITS) ?? [])
  const numbers = words.map((word) => ROMAN[word] ?? Number(word))
  return numbers.length > 0 && !numbers.includes(own)
}

export interface Evidence {
  exact: readonly string[]
  wide: readonly string[]
  hints: readonly string[]
}

export interface Place {
  under: string | undefined
  wide: string | undefined
}

export function inside(tag: string | undefined, more: readonly string[], above: Ties): string | undefined {
  return tag && narrowest([...more.filter((other) => outward(above, other).includes(tag)), tag], above)
}

export function placeIn({ exact, wide, hints }: Evidence, above: Ties): Place {
  return {
    under: inside(narrowest(exact, above), [...wide, ...hints], above),
    wide: inside(narrowest(wide, above), hints, above),
  }
}

export interface Seat {
  home: string | undefined
  lead: boolean
}

export function votedBy(cast: readonly Seat[], above: Ties): string | undefined {
  const seats = cast.map(({ home, lead }) => ({ lead, line: home ? [home, ...outward(above, home)] : [] }))
  const known = seats.filter(({ line }) => line.length > 0)
  if (known.length < LEAST_CAST) return undefined
  const leads = seats.filter(({ lead }) => lead)
  const votes = new Map<string, number>()
  for (const tag of known.flatMap(({ line }) => line)) votes.set(tag, (votes.get(tag) ?? 0) + 1)
  const led = (tag: string) =>
    leads.length > 0 && leads.filter(({ line }) => line.includes(tag)).length * 2 >= leads.length
  const held = [...votes]
    .filter(([tag, count]) => count * 3 >= known.length * 2 && (known.length * 2 >= cast.length || led(tag)))
    .sort(([a, x], [b, y]) => y - x || byText(a, b))
    .map(([tag]) => tag)
  return narrowest(held, above)
}

export interface Played {
  tags: readonly string[]
  cast: readonly Seat[]
}

export function castLines(works: readonly Played[], above: Ties, { within }: Copyrights): Map<string, Set<string>> {
  const out = new Map([...above].map(([tag, ups]) => [tag, new Set(ups)]))
  for (const { tags, cast } of works) {
    const up = votedBy(cast, above)
    if (up) for (const tag of tags) if (within.get(tag)?.works.some(([at]) => at === up)) tie(out, tag, up)
  }
  return out
}

export interface Labelled {
  labels: readonly string[]
  under: ReadonlySet<string>
}

export function labelledUnder(
  works: readonly Labelled[],
  named: Ties,
  above: Ties,
): (labels: readonly string[]) => string | undefined {
  const carried = new Map<string, number>()
  const held = new Map<string, Map<string, number>>()
  for (const { labels, under } of works) {
    if (under.size === 0) continue
    for (const label of new Set(labels)) {
      carried.set(label, (carried.get(label) ?? 0) + 1)
      for (const tag of named.get(label) ?? []) {
        const counts = held.get(label) ?? new Map<string, number>()
        if (under.has(tag)) held.set(label, counts.set(tag, (counts.get(tag) ?? 0) + 1))
      }
    }
  }
  const means = (label: string) =>
    [...(held.get(label) ?? [])].flatMap(([tag, count]) =>
      surely(count, carried.get(label) ?? 0, LABELLED) ? [tag] : [],
    )
  return (labels) => {
    const tags = [...new Set(labels.flatMap(means))]
    const nearest = narrowest(tags, above)
    const line = new Set(nearest ? [nearest, ...outward(above, nearest)] : [])
    return tags.every((tag) => line.has(tag)) ? nearest : undefined
  }
}
