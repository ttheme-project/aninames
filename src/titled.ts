import type { Staged } from './build.ts'
import type { KeyedWork } from './families.ts'
import { otherNumber, outward, type Ties, turned } from './lineage.ts'
import { flat, japanese, open, qualifiers, titleWords } from './text.ts'

const TAG = 'danbooru:'

const LEAST_LETTERS = 5

const LEAST_WORDS = 2

const UNFINISHED = 'of'

const LEAST_NAME = 4

const LEAST_JAPANESE_NAME = 3

const LEAST_JAPANESE = 8

const LONG_KATAKANA = 10

const LEAST_SIBLINGS = 6

const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+/u

const ALL_KATAKANA = /^[\p{Script=Katakana}ー\P{L}]+$/u

const BREAK = /[:：]/

const BRACKETS = /[[\]()（）「」『』【】《》〈〉“”"]/g

const RUNS_ON = /[ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ]/

export interface Titled {
  tag: string
  by: 'own name' | 'shared name' | 'words inside'
}

interface Spelled {
  text: string
  meets: (at: number, letters: RegExp) => boolean
  follows: (at: number, letters: RegExp) => boolean
}

function remember(map: Map<string, Set<string>>, key: string, value: string): void {
  map.set(key, (map.get(key) ?? new Set<string>()).add(value))
}

function spelledOf(title: string): Spelled {
  const letters: string[] = []
  const breaks = new Set<number>()
  let text = ''
  for (const letter of title.normalize('NFKC')) {
    const folded = flat(letter)
    if (!folded) breaks.add(text.length)
    text += folded
    for (let left = folded.length; left > 0; left--) letters.push(letter)
  }
  const follows = (at: number, of: RegExp) => !breaks.has(at) && of.test(letters[at] ?? '')
  return { text, follows, meets: (at, of) => follows(at, of) && of.test(letters[at - 1] ?? '') }
}

function commonNames(names: Ties, above: Ties): Map<string, string> {
  const below = turned(above)
  const common = new Map<string, string>()
  for (const [tag, own] of names) {
    const [up] = outward(above, tag)
    if (!up) continue
    const siblings = outward(below, up).filter((other) => other !== tag && !outward(above, other).includes(tag))
    for (const name of own) {
      const begun = siblings.filter((other) => [...(names.get(other) ?? [])].some((each) => each.startsWith(name)))
      if (begun.length >= LEAST_SIBLINGS) common.set(name, up)
    }
  }
  return common
}

export function titledUnder(
  staged: readonly Staged[],
  above: Ties,
  titles: Ties,
): (title: string) => Titled | undefined {
  const worded = new Map<string, Set<string>>()
  const broken = new Set<string>()
  const written = new Map<string, Set<string>>()
  const borrowed = new Map<string, Set<string>>()
  const starts = new Map<string, Set<string>>()
  const names = new Map<string, Set<string>>()
  for (const { entry } of staged) {
    const tag = entry.id.slice(TAG.length)
    if (!entry.family || !qualifiers(tag.replace(/_/g, ' ')).quals.every(open)) continue
    const vague = new Set(
      entry.names
        .map(({ text }) => qualifiers(text))
        .filter(({ quals }) => !quals.every(open))
        .map(({ base }) => flat(base)),
    )
    for (const text of entry.link ?? []) {
      const words = titleWords(text)
      const name = flat(text)
      if (vague.has(name)) continue
      const whole = words.length >= LEAST_WORDS && words.at(-1) !== UNFINISHED
      if (whole && words.join('').length >= LEAST_LETTERS) {
        remember(worded, words.join(' '), tag)
        if (BREAK.test(text)) broken.add(words.join(' '))
      }
      if (!japanese(text) || name.length < LEAST_JAPANESE) continue
      remember(names, tag, name)
      const own = !ALL_KATAKANA.test(text) || [...(titles.get(tag) ?? [])].some((title) => title.includes(name))
      remember(own ? written : borrowed, name, tag)
      remember(starts, name.slice(0, LEAST_WORDS), name)
    }
  }
  const common = commonNames(names, above)
  const broadest = (tags: ReadonlySet<string>) =>
    [...tags].find((tag) => [...tags].every((other) => other === tag || outward(above, other).includes(tag)))
  const meant = (tags: ReadonlySet<string>): Titled | undefined => {
    const tag = broadest(tags)
    return tag ? { tag, by: tags.size > 1 ? 'shared name' : 'own name' } : undefined
  }
  const starting = (text: string) => {
    const spans = text.replace(BRACKETS, ' ').split(BREAK).map(titleWords)
    const words = spans.flat()
    const ends = new Set(spans.map((_, at) => spans.slice(0, at + 1).flat().length))
    const whole = (name: string, at: number) => at <= (spans[0] ?? []).length || ends.has(at) || broken.has(name)
    for (let at = words.length; at >= LEAST_WORDS; at--) {
      const name = words.slice(0, at).join(' ')
      const tags = worded.get(name)
      if (tags && whole(name, at)) return tags
    }
    return undefined
  }
  const holding = (title: string) => {
    const { text, follows, meets } = spelledOf(title)
    const cut = (at: number) => follows(at, RUNS_ON) || meets(at, /\d/) || meets(at, /[a-z]/i)
    const tagsAt = (name: string, at: number) => {
      const ends = [at, at + name.length]
      if (ends.some(cut)) return undefined
      const alone = name.length >= LONG_KATAKANA && !ends.some((end) => meets(end, /[\p{Script=Katakana}ー]/u))
      return written.get(name) ?? (alone || name === text ? borrowed.get(name) : undefined)
    }
    let longest: { name: string; tags: ReadonlySet<string> } | undefined
    for (let at = 0; at + LEAST_JAPANESE <= text.length; at++) {
      for (const name of starts.get(text.slice(at, at + LEAST_WORDS)) ?? []) {
        if (name.length <= (longest?.name.length ?? 0) || !text.startsWith(name, at)) continue
        const tags = tagsAt(name, at)
        if (tags) longest = { name, tags }
      }
    }
    const franchise = longest && longest.name !== text ? common.get(longest.name) : undefined
    if (franchise) return { tag: franchise, by: 'shared name' } as const
    return longest && meant(longest.tags)
  }
  return (title) => {
    const started = starting(title)
    if (started) return meant(started)
    const held = holding(title)
    if (held) return held
    const tags = title.normalize('NFKC').split(JAPANESE).slice(1).map(starting).find(Boolean)
    const tag = tags && broadest(tags)
    return tag ? { tag, by: 'words inside' } : undefined
  }
}

const sameStart = (a: string, b: string) => {
  let at = 0
  while (at < a.length && a[at] === b[at]) at++
  return at
}

export function strangersIn(
  staged: readonly Staged[],
  works: ReadonlyMap<string, Pick<KeyedWork, 'year'>>,
  tagged: (root: string) => readonly string[],
  titlesOf: (root: string) => readonly string[],
  above: Ties,
): (root: string, tag: string) => boolean {
  const names = new Map(
    staged.flatMap(({ entry }) =>
      entry.family ? [[entry.id.slice(TAG.length), new Set(entry.link?.map(flat))] as const] : [],
    ),
  )
  const since = new Map<string, number>()
  const titles = new Map<string, Set<string>>()
  for (const [root, { year }] of works) {
    const tags = tagged(root)
    for (const tag of [...tags, ...outward(above, ...tags)]) {
      if (year) since.set(tag, Math.min(since.get(tag) ?? year, year))
    }
    for (const tag of tags) {
      titles.set(tag, (titles.get(tag) ?? new Set<string>()).union(new Set(titlesOf(root).map(flat))))
    }
  }
  return (root, tag) => {
    const broader = outward(above, tag)
    if (broader.length === 0 || qualifiers(tag.replace(/_/g, ' ')).quals.some(open)) return false
    const said = titlesOf(root)
    if (otherNumber(tag, said)) return true
    if ((works.get(root)?.year ?? Number.POSITIVE_INFINITY) >= (since.get(tag) ?? 0)) return false
    const wider = new Set(broader.flatMap((up) => [...(names.get(up) ?? [])]))
    const long = (name: string) => name.length >= (japanese(name) ? LEAST_JAPANESE_NAME : LEAST_NAME)
    const own = [...(names.get(tag) ?? [])].filter((name) => long(name) && !wider.has(name))
    const held = [...(titles.get(tag) ?? [])]
    const beyond = (start: string) =>
      start.length > Math.max(LEAST_NAME, ...[...wider].flatMap((name) => (start.includes(name) ? name.length : [])))
    const called = said.map(flat)
    return !called.some(
      (title) =>
        [...own, ...held].some((name) => title.includes(name)) ||
        held.some((other) => sameStart(title, other) < title.length && beyond(title.slice(0, sameStart(title, other)))),
    )
  }
}
