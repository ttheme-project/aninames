import { foldHan } from './han.ts'
import type { Name } from './model.ts'
import { flat, hasHangul, japanese, qualifiers, soundKeys } from './text.ts'

const LEAST_POSTS = 100

const LEAST_VOUCHED = 20

export const LEADING = 0.15

const SHORTEST = 2

const LONGER = 3

export interface Person {
  root: string
  spelled: ReadonlySet<string>
  sounds: ReadonlySet<string>
  tagged: boolean
}

export interface Standing {
  posts: number
  share: number
  vouched: boolean
  comparable: boolean
}

export function isKnown({ posts, share, vouched, comparable }: Standing): boolean {
  if (posts >= LEAST_POSTS) return true
  return comparable && (share >= LEADING || (vouched && posts >= LEAST_VOUCHED))
}

export type Seat = { of: string } | 'alone' | 'unsure'

export function spellingsOf(names: readonly Name[]): Set<string> {
  return new Set(
    names.flatMap(({ text, kind }) => {
      const key = kind === 'reading' ? '' : foldHan(flat(qualifiers(text).base))
      return key ? [key] : []
    }),
  )
}

export function soundsOf(names: readonly Name[]): Set<string> {
  return new Set(names.flatMap(({ text, lang }) => (lang?.startsWith('zh') ? [] : soundKeys(qualifiers(text).base))))
}

function near(a: string, b: string): boolean {
  const [short, long] = [...a].length <= [...b].length ? [a, b] : [b, a]
  const [least, most] = [[...short].length, [...long].length]
  return least >= SHORTEST && most >= LONGER && least * 2 >= most && long.includes(short)
}

export function seatOf({ spelled, sounds }: Pick<Person, 'spelled' | 'sounds'>, cast: readonly Person[]): Seat {
  const same = cast.filter((person) => !person.spelled.isDisjointFrom(spelled))
  const [only, ...more] = same
  if (only) return more.length === 0 && !only.tagged ? { of: only.root } : 'unsure'
  const [heard, ...others] = cast.filter((person) => !person.sounds.isDisjointFrom(sounds))
  if (heard && others.length === 0 && !heard.tagged) return { of: heard.root }
  const close = (person: Person) =>
    [...person.spelled].some((theirs) => [...spelled].some((mine) => near(mine, theirs)))
  return cast.some((person) => !person.tagged && close(person)) ? 'unsure' : 'alone'
}

const LONGEST = 10

const FAN_ART = /(?:アート|あーと|[ー〜~][とト])$/u

function titled(tag: string): string {
  return tag.replace(/(^|[\s-])(\p{L})/gu, (_, before: string, letter: string) => `${before}${letter.toUpperCase()}`)
}

function proper(text: string): boolean {
  return ([...text].length <= LONGEST || text.includes('・')) && !FAN_ART.test(text)
}

export function calledAlone(names: readonly Name[]): { own: Name[]; rest: Name[] } {
  const base = ({ text }: Name) => qualifiers(text).base
  const main = names.filter(({ kind }) => kind === 'main')
  const others = names.filter(({ kind }) => kind !== 'main')
  const spoken = main
    .slice(0, 1)
    .flatMap((name): Name[] => [{ text: titled(base(name)), lang: 'en', kind: 'official' }])
  const first = [
    { lang: 'ja', in: japanese },
    { lang: 'ko', in: hasHangul },
  ].flatMap(({ lang, in: written }): Name[] => {
    const found = others.find((name) => written(base(name)) && (name.lang ?? lang) === lang && proper(base(name)))
    return found ? [{ text: base(found), lang, kind: 'official' }] : []
  })
  return { own: [...main, ...spoken, ...first], rest: others.map(({ text, kind }) => ({ text, kind })) }
}
