import type { Entry } from './model.ts'
import { flat, titleKey } from './text.ts'

export function tiesOf(entry: Entry): string[] {
  return [...(entry.within ?? []), ...(entry.related ?? [])]
}

export function upward(entry: Entry): string[] {
  return entry.within ?? []
}

export function levelsOf(
  parents: ReadonlyMap<string, ReadonlySet<string>>,
  root: string,
  hops = 8,
): Map<string, number> {
  const levels = new Map([[root, 0]])
  let frontier = [root]
  for (let level = 1; level <= hops && frontier.length > 0; level++) {
    const next: string[] = []
    for (const at of frontier) {
      for (const up of parents.get(at) ?? []) {
        if (levels.has(up)) continue
        levels.set(up, level)
        next.push(up)
      }
    }
    frontier = next
  }
  return levels
}

type Links = ReadonlyMap<string, ReadonlySet<string>>

const LEAST_NAME = 2

const SAME_START = 4

const UNRELATED = 3

const LEAST_PART = 3

const JOINED = /[×✕✖⨯]|\s(?:x|vs\.?|meets)\s/i

const FILLER = new Set([
  'a',
  'an',
  'and',
  'animation',
  'chapter',
  'film',
  'final',
  'ga',
  'gekijouban',
  'movie',
  'new',
  'no',
  'of',
  'ona',
  'ova',
  'part',
  'recap',
  'season',
  'series',
  'special',
  'the',
  'to',
  'tv',
  'wa',
])

export function wordsOf(text: string): Set<string> {
  return new Set(
    titleKey(text)
      .split(' ')
      .filter((word) => word.length > 1 && !FILLER.has(word) && !/^(\d+|[ivx]+)$/.test(word)),
  )
}

export function alike(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const shorter = Math.min(a.size, b.size)
  if (shorter === 0) return false
  let shared = 0
  for (const word of a) if (b.has(word)) shared++
  return shared * 2 >= shorter
}

export function namedAlike(a: ReadonlySet<string> = new Set(), b: ReadonlySet<string> = new Set()): boolean {
  const theirs = [...b].filter((name) => name.length >= LEAST_NAME)
  return [...a].some(
    (x) =>
      x.length >= LEAST_NAME &&
      theirs.some(
        (y) =>
          x.includes(y) ||
          y.includes(x) ||
          (x.length >= SAME_START && x.slice(0, SAME_START) === y.slice(0, SAME_START)),
      ),
  )
}

export function gatheringsOf(links: Links, names: Links): Set<string> {
  const alikeIn = (a: string, b: string) => namedAlike(names.get(a), names.get(b))
  const out = new Set<string>()
  for (const [work, others] of links) {
    const groups: string[][] = []
    for (const other of others.size < UNRELATED ? [] : others) {
      if (alikeIn(work, other)) continue
      const group = groups.find((known) => known.some((at) => links.get(at)?.has(other) || alikeIn(at, other)))
      if (group) group.push(other)
      else groups.push([other])
    }
    if (groups.length >= UNRELATED) out.add(work)
  }
  return out
}

export function joinedParts(title: string): string[] {
  const parts = title
    .split(JOINED)
    .map(flat)
    .filter((part) => part.length >= LEAST_PART)
  return parts.length > 1 ? parts : []
}

export function crossoversOf(
  links: Links,
  names: Links,
  joined: ReadonlyMap<string, readonly (readonly string[])[]>,
): Set<string> {
  const calls = (part: string, other: string) =>
    [...(names.get(other) ?? [])].some(
      (name) => name.length >= LEAST_PART && (part.startsWith(name) || part.endsWith(name)),
    )
  const only = (part: string, not: string, others: readonly string[]) =>
    others.some((other) => calls(part, other) && !calls(not, other))
  const out = new Set<string>()
  for (const [work, titles] of joined) {
    const others = [...(links.get(work) ?? [])]
    const crosses = (a: string, b: string) => only(a, b, others) && only(b, a, others)
    if (titles.some((parts) => parts.some((a, at) => parts.slice(at + 1).some((b) => crosses(a, b))))) out.add(work)
  }
  return out
}

export function withoutGatherings(
  links: Links,
  names: Links,
  gathered: ReadonlySet<string>,
  crossed: ReadonlySet<string>,
): Map<string, Set<string>> {
  const passes = (a: string, b: string) =>
    !(crossed.has(a) || crossed.has(b)) &&
    (!(gathered.has(a) || gathered.has(b)) || namedAlike(names.get(a), names.get(b)))
  return new Map(
    [...links].map(([work, others]) => [work, new Set([...others].filter((other) => passes(work, other)))]),
  )
}
