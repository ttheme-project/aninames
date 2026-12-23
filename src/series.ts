import { narrowest, outward, type Ties } from './lineage.ts'

const LEAST_WORKS = 2

const NEARLY_ALL = 0.75

export interface Series {
  key: string
  works: readonly string[]
  called: readonly string[]
  taken: boolean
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
  for (const { key, works, called, taken } of all) {
    if (works.length < LEAST_WORKS) continue
    const counts = counted(works)
    const whole = [...counts].flatMap(([tag, count]) => (count >= NEARLY_ALL * works.length ? [tag] : []))
    const [named] = called
      .filter((each) => counts.has(each))
      .sort(
        (a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || outward(above, a).length - outward(above, b).length,
      )
    const tag = named ?? narrowest(whole, above)
    if (tag) for (const work of works) if (tagsOf(work).length === 0) seat(work, tag)
    if (tag || taken) continue
    seats.alone.push(key)
    for (const work of works) seat(work, key)
    for (const [part, count] of counts) {
      const most = count * 2 >= (stated.get(part) ?? 0)
      if (most && (count > 1 || count * 2 >= sizeOf(part))) seats.tied.push([part, key])
    }
  }
  return seats
}
