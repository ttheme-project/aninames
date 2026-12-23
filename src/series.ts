import type { Staged } from './build.ts'
import { groupsOf, type WorkGraph } from './families.ts'
import { keyOf, narrowest, outward, type Ties } from './lineage.ts'
import { calledAs } from './spine.ts'
import { flat } from './text.ts'
import { node, type Union } from './union.ts'

const LEAST_WORKS = 2

const NEARLY_ALL = 0.75

export interface Series {
  key: string
  works: readonly string[]
  called: readonly string[]
  taken: boolean
  tag?: string | undefined
}

export interface Seats {
  alone: string[]
  under: Map<string, string[]>
  tied: [tag: string, series: string][]
}

export function seatSeries(
  all: readonly Series[],
  tagsOf: (work: string) => readonly string[],
  sizeOf: (tag: string) => number,
  above: Ties,
): Seats {
  const stated = new Map<string, number>()
  const counted = (works: Iterable<string>) => {
    const counts = new Map<string, number>()
    for (const work of works) for (const tag of tagsOf(work)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    return counts
  }
  for (const [tag, count] of counted(new Set(all.flatMap(({ works }) => works)))) stated.set(tag, count)
  const seats: Seats = { alone: [], under: new Map(), tied: [] }
  const seat = (work: string, key: string) => seats.under.set(work, [...(seats.under.get(work) ?? []), key])
  for (const { key, works, called, taken, tag: is } of all) {
    if (works.length < LEAST_WORKS) continue
    const counts = counted(works)
    const whole = [...counts].flatMap(([tag, count]) => (count >= NEARLY_ALL * works.length ? [tag] : []))
    const [named] = called
      .filter((each) => counts.has(each))
      .sort(
        (a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || outward(above, a).length - outward(above, b).length,
      )
    const tag = is ? undefined : (named ?? narrowest(whole, above))
    if (tag) for (const work of works) if (tagsOf(work).length === 0) seat(work, tag)
    if (tag || (taken && !is)) continue
    if (!is) seats.alone.push(key)
    for (const work of works) seat(work, key)
    for (const [part, count] of counts) {
      const most = count * 2 >= (stated.get(part) ?? 0)
      if (most && (count > 1 || count * 2 >= sizeOf(part))) seats.tied.push([part, key])
    }
  }
  return seats
}

export function seriesOf(
  staged: readonly Staged[],
  union: Union,
  { families }: Pick<WorkGraph, 'families'>,
  rootOf: (work: string) => string,
  known: (root: string) => boolean,
): (Series & { from: Staged[] })[] {
  const tagsCalled = calledAs(staged)
  const stands = new Map([...families].flatMap(([tag, { series = [] }]) => series.map((item) => [item, tag] as const)))
  const all = staged.flatMap((s) => {
    const { attach, kind, id, names, parts = [] } = s.entry
    if (attach || kind !== 'work' || parts.length === 0) return []
    const self = node('work', id)
    const tag = stands.get(self)
    const works = new Set([id, ...parts].map((ref) => rootOf(node('work', ref))).filter(known))
    const said = new Set(names.flatMap(({ text, kind }) => (kind === 'official' ? [flat(text)] : [])))
    const called = tagsCalled(names).map(keyOf)
    return [
      { key: keyOf(tag ?? id), works, called, said, taken: union.anchored(self), tag: tag && keyOf(tag), from: s },
    ]
  })
  const byId = new Map(all.map((each): [string, typeof each] => [each.from.entry.id, each]))
  const one = (a: string, b: string) => {
    const [x, y] = [byId.get(a), byId.get(b)]
    return Boolean(x && y && !x.taken && !y.taken && !x.said.isDisjointFrom(y.said) && !x.works.isDisjointFrom(y.works))
  }
  return groupsOf([...byId.keys()], one).map((ids) => {
    const items = ids.flatMap((id) => byId.get(id) ?? [])
    const [first] = items as [(typeof items)[number]]
    const works = [...new Set(items.flatMap((each) => [...each.works]))]
    return { ...first, works, called: items.flatMap((each) => each.called), from: items.map((each) => each.from) }
  })
}
