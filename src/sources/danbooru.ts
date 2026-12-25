import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { type Entry, type Name, ref, type Source, USER_AGENT } from '../model.ts'
import { fresh, json, reasonOf, sleep } from '../net.ts'
import { flat, hasHangul, hasKanji, qualifiers } from '../text.ts'

const HOST = (process.env.ANINAMES_DANBOORU ?? 'https://danbooru.donmai.us').replace(/\/+$/, '')

const LOGIN = process.env.ANINAMES_DANBOORU_LOGIN ?? ''

const KEY = process.env.ANINAMES_DANBOORU_KEY ?? ''

const USER = process.env.ANINAMES_DANBOORU_USER ?? ''

const AUTH: Record<string, string> = {
  ...(LOGIN && KEY ? { Authorization: `Basic ${Buffer.from(`${LOGIN}:${KEY}`).toString('base64')}` } : {}),
  ...(/^\d+$/.test(USER) ? { 'User-Agent': `${USER_AGENT}; user #${USER}` } : {}),
}

const MIN_POSTS = 5

const CHARACTER = 4

const COPYRIGHT = 3

const MIN_WORK_POSTS = 100

const META = new Set(['original'])

const PAGE = 1000

const PACE = 1000

const TRIES = 4

const DAYS = 7

const FILES = {
  tags: 'tags.json',
  aliases: 'aliases.json',
  wiki: 'wiki.json',
  works: 'works.json',
  titles: 'titles.json',
  renames: 'renames.json',
  lines: 'lines.json',
  forms: 'forms.json',
  casts: 'casts.json',
  rosters: 'rosters.json',
  origins: 'origins.json',
} as const

type Part = keyof typeof FILES

interface Tag {
  name: string
  post_count: number
  is_deprecated: boolean
}

interface Meta {
  host: string
  date: string
  threshold: number
  counts: Record<Part, number>
  requests: number
}

interface Row {
  id: number
}

interface TagRow extends Row, Tag {}

interface PairRow extends Row {
  antecedent_name: string
  consequent_name: string
}

interface WikiRow extends Row {
  title: string
  other_names: string[]
}

interface BodyRow extends Row {
  title: string
  body: string
}

interface Query {
  path: string
  search: Record<string, string>
  only: string
}

const aliased = (category: number, least: number): Query => ({
  path: '/tag_aliases.json',
  search: {
    'search[status]': 'active',
    'search[consequent_tag][category]': `${category}`,
    'search[consequent_tag][post_count]': `>=${least}`,
  },
  only: 'id,antecedent_name,consequent_name',
})

const implied = (category: number): Query => ({
  path: '/tag_implications.json',
  search: { 'search[status]': 'active', 'search[consequent_tag][category]': `${category}` },
  only: 'id,antecedent_name,consequent_name',
})

const described = (category: number, least: number): Query => ({
  path: '/wiki_pages.json',
  search: {
    'search[is_deleted]': 'false',
    'search[tag][category]': `${category}`,
    'search[tag][post_count]': `>=${least}`,
  },
  only: 'id,title,body',
})

const QUERIES: Record<Part, Query> = {
  tags: {
    path: '/tags.json',
    search: { 'search[category]': `${CHARACTER}`, 'search[post_count]': `>=${MIN_POSTS}` },
    only: 'id,name,post_count,is_deprecated',
  },
  aliases: aliased(CHARACTER, MIN_POSTS),
  wiki: {
    path: '/wiki_pages.json',
    search: {
      'search[is_deleted]': 'false',
      'search[other_names_present]': 'true',
      'search[tag][category]': `${CHARACTER}`,
      'search[tag][post_count]': `>=${MIN_POSTS}`,
    },
    only: 'id,title,other_names',
  },
  works: {
    path: '/tags.json',
    search: { 'search[category]': `${COPYRIGHT}`, 'search[post_count]': `>=${MIN_WORK_POSTS}` },
    only: 'id,name,post_count,is_deprecated',
  },
  titles: {
    path: '/wiki_pages.json',
    search: {
      'search[is_deleted]': 'false',
      'search[other_names_present]': 'true',
      'search[tag][category]': `${COPYRIGHT}`,
      'search[tag][post_count]': `>=${MIN_WORK_POSTS}`,
    },
    only: 'id,title,other_names',
  },
  renames: aliased(COPYRIGHT, MIN_WORK_POSTS),
  lines: implied(COPYRIGHT),
  forms: implied(CHARACTER),
  casts: described(COPYRIGHT, MIN_WORK_POSTS),
  rosters: {
    path: '/wiki_pages.json',
    search: { 'search[is_deleted]': 'false', 'search[title_normalize]': 'list_of_*characters*' },
    only: 'id,title,body',
  },
  origins: described(CHARACTER, MIN_POSTS),
}

let requests = 0

let last = 0

async function get<T>(url: string): Promise<T> {
  let failure: unknown
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    const wait = last + PACE * attempt ** 2 - Date.now()
    if (wait > 0) await sleep(wait)
    last = Date.now()
    requests++
    try {
      return await json<T>(url, { headers: AUTH })
    } catch (error) {
      failure = error
    }
  }
  const reason = reasonOf(failure)
  throw new Error(
    `aninames: ${url} failed ${TRIES} times (${reason}); ANINAMES_DANBOORU_USER names the account danbooru asks for, and ANINAMES_DANBOORU another Danbooru host`,
  )
}

async function* pages<T extends Row>(part: Part): AsyncIterable<T[]> {
  const query = QUERIES[part]
  let after = 0
  for (;;) {
    const params = new URLSearchParams({ ...query.search, only: query.only, limit: `${PAGE}`, page: `a${after}` })
    const rows = await get<T[]>(`${HOST}${query.path}?${params}`)
    if (rows.length === 0) return
    yield rows
    if (rows.length < PAGE) return
    after = Math.max(...rows.map((row) => row.id))
  }
}

async function save(path: string, value: unknown): Promise<void> {
  await Bun.write(`${path}.part`, `${JSON.stringify(value)}\n`)
  await rename(`${path}.part`, path)
}

async function collect<T extends Row>(part: Part, keep: (row: T) => void): Promise<void> {
  let count = 0
  let page = 0
  for await (const rows of pages<T>(part)) {
    for (const row of rows) keep(row)
    count += rows.length
    page++
    if (page % 10 === 0) console.log(`danbooru ${part}: ${count} after ${page} pages`)
  }
  console.log(`danbooru ${part}: ${count} in ${page} pages`)
}

async function tagsOf(part: 'tags' | 'works'): Promise<Tag[]> {
  const tags: Tag[] = []
  await collect<TagRow>(part, (row) =>
    tags.push({ name: row.name, post_count: row.post_count, is_deprecated: row.is_deprecated }),
  )
  return tags.sort((a, b) => b.post_count - a.post_count || a.name.localeCompare(b.name))
}

async function pagesOf(part: 'wiki' | 'titles'): Promise<Record<string, string[]>> {
  const wiki = new Map<string, string[]>()
  await collect<WikiRow>(part, (row) => wiki.set(row.title, row.other_names))
  return Object.fromEntries([...wiki].sort(([a], [b]) => a.localeCompare(b)))
}

async function aliasesOf(part: 'aliases' | 'renames'): Promise<Record<string, string>> {
  const aliases = new Map<string, string>()
  await collect<PairRow>(part, (row) => aliases.set(row.antecedent_name, row.consequent_name))
  return Object.fromEntries([...aliases].sort(([a], [b]) => a.localeCompare(b)))
}

async function impliedOf(part: 'lines' | 'forms'): Promise<Record<string, string[]>> {
  const broader = new Map<string, string[]>()
  await collect<PairRow>(part, ({ antecedent_name: tag, consequent_name: up }) =>
    broader.set(tag, [...(broader.get(tag) ?? []), up].sort()),
  )
  return Object.fromEntries([...broader].sort(([a], [b]) => a.localeCompare(b)))
}

export function linksOf(body: string): string[] {
  const targets = [...body.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)]
  return [...new Set(targets.map(([, target = '']) => target.trim().toLowerCase().replace(/\s+/g, '_')))]
}

async function linkedFrom(part: 'casts' | 'rosters' | 'origins'): Promise<Record<string, string[]>> {
  const linked = new Map<string, string[]>()
  await collect<BodyRow>(part, ({ title, body }) => {
    const links = linksOf(body)
    if (links.length > 0) linked.set(title, links)
  })
  return Object.fromEntries([...linked].sort(([a], [b]) => a.localeCompare(b)))
}

const FETCHERS: Record<Part, () => Promise<unknown>> = {
  tags: () => tagsOf('tags'),
  works: () => tagsOf('works'),
  titles: () => pagesOf('titles'),
  aliases: () => aliasesOf('aliases'),
  renames: () => aliasesOf('renames'),
  wiki: () => pagesOf('wiki'),
  lines: () => impliedOf('lines'),
  forms: () => impliedOf('forms'),
  casts: () => linkedFrom('casts'),
  rosters: () => linkedFrom('rosters'),
  origins: () => linkedFrom('origins'),
}

function countOf(value: unknown): number {
  return Array.isArray(value) ? value.length : Object.keys(value as object).length
}

async function read<T>(raw: string, part: Part): Promise<T> {
  const file = Bun.file(join(raw, FILES[part]))
  if (!(await file.exists())) {
    throw new Error(`aninames: ${join(raw, FILES[part])} is missing; run fetch danbooru first`)
  }
  return (await file.json()) as T
}

function display(text: string): string {
  return text.replace(/_+/g, ' ').trim()
}

function hasKana(text: string): boolean {
  return /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)
}

function langOf(text: string): string | undefined {
  if (hasHangul(text)) return 'ko'
  if (hasKana(text)) return 'ja'
  return undefined
}

const JOINED =
  /[×✕✖⨯]|users入り|\d+users|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]x[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

const ADDRESS = /^[a-z][a-z0-9+.-]*:\/\/|^www\.|\.(com|net|org|jp|cn|kr)(\/|$)/i

function usable(text: string): boolean {
  return text.length > 0 && !JOINED.test(qualifiers(text).base) && !ADDRESS.test(text)
}

function baseOf(tag: string): string {
  return qualifiers(display(tag)).base.toLowerCase()
}

function ownersOf(wiki: Map<string, string[]>): Map<string, string[]> {
  const owners = new Map<string, string[]>()
  for (const [title, others] of wiki) {
    for (const text of new Set(others.map(display))) {
      const list = owners.get(text)
      if (list) list.push(title)
      else owners.set(text, [title])
    }
  }
  return owners
}

const refsOf = (tags: readonly string[]) => tags.map((tag) => ref('danbooru', tag))

function synonymsOf(aliases: Readonly<Record<string, string>>): Map<string, string[]> {
  const synonyms = new Map<string, string[]>()
  for (const [tag, now] of Object.entries(aliases)) synonyms.set(now, [...(synonyms.get(now) ?? []), tag].sort())
  return synonyms
}

function linkedTo(
  tags: readonly Tag[],
  aliases: Readonly<Record<string, string>>,
): (links: readonly string[]) => string[] {
  const known = new Set(tags.flatMap((tag) => (tag.is_deprecated ? [] : [tag.name])))
  return (links) => [...new Set(links.map((link) => aliases[link] ?? link).filter((link) => known.has(link)))]
}

function entryOf(
  tag: Tag,
  synonyms: string[],
  others: string[],
  owners: Map<string, string[]>,
  broader: readonly string[],
  origins: readonly string[],
): Entry {
  const seen = new Set<string>()
  const names: Name[] = []
  const add = (text: string, kind: Name['kind']) => {
    const key = text.toLowerCase()
    if (!text || seen.has(key)) return
    seen.add(key)
    const lang = langOf(text)
    names.push(lang ? { text, lang, kind } : { text, kind })
  }
  add(display(tag.name), 'main')
  for (const synonym of synonyms) add(display(synonym), 'synonym')
  const base = baseOf(tag.name)
  const link: string[] = []
  for (const other of others) {
    const text = display(other)
    const shared = owners.get(text) ?? []
    if (!usable(text) || shared.some((owner) => baseOf(owner) !== base)) continue
    add(text, 'synonym')
    if (shared.length <= 1 && (hasKana(text) || hasKanji(text)) && !link.includes(text)) link.push(text)
  }
  const entry: Entry = { id: ref('danbooru', tag.name), kind: 'character', names, rank: tag.post_count }
  if (synonyms.length > 0) entry.refs = refsOf(synonyms)
  if (broader.length > 0) entry.within = refsOf(broader)
  if (link.length > 0) entry.link = link
  if (origins.length > 0) entry.from = refsOf(origins)
  return entry
}

export default {
  name: 'danbooru',
  layer: 'unlicensed',
  license: 'unstated (Danbooru API)',
  async fetch(raw) {
    const meta = Bun.file(join(raw, 'meta.json'))
    const known = (await meta.exists()) ? ((await meta.json()) as Meta) : undefined
    const stale: Part[] = []
    for (const part of Object.keys(FILES) as Part[]) {
      if (known?.threshold !== MIN_POSTS || !(await fresh(join(raw, FILES[part]), DAYS))) stale.push(part)
    }
    if (stale.length === 0) {
      console.log(`danbooru: raw files are under ${DAYS} days old; delete them to fetch again`)
      return
    }
    requests = 0
    const fetched = new Map<Part, unknown>()
    try {
      for (const part of stale) fetched.set(part, await FETCHERS[part]())
    } catch (error) {
      const kept = await Promise.all(Object.values(FILES).map((file) => Bun.file(join(raw, file)).exists()))
      if (!known || !kept.every(Boolean)) throw error
      const reason = reasonOf(error)
      console.log(`::warning::danbooru did not answer (${reason}); staging its raw files from ${known.date}`)
      return
    }
    const counts = { ...known?.counts } as Record<Part, number>
    for (const [part, value] of fetched) {
      await save(join(raw, FILES[part]), value)
      counts[part] = countOf(value)
    }
    const next: Meta = { host: HOST, date: new Date().toISOString(), threshold: MIN_POSTS, counts, requests }
    await save(join(raw, 'meta.json'), next)
    console.log(
      `danbooru: ${counts.tags} character tags with ${MIN_POSTS}+ posts, ${counts.aliases} aliases, ${counts.wiki} wiki pages with other names, ${counts.lines} copyrights and ${counts.forms} characters under a broader tag, ${counts.casts} copyrights and ${counts.origins} characters whose page links others; ${requests} requests to ${HOST}`,
    )
  },
  async dated(raw) {
    const meta = Bun.file(join(raw, 'meta.json'))
    return (await meta.exists()) ? ((await meta.json()) as Meta).date.slice(0, 10) : undefined
  },
  async *stage(raw) {
    const tags = await read<Tag[]>(raw, 'tags')
    const wiki = new Map(Object.entries(await read<Record<string, string[]>>(raw, 'wiki')))
    const synonyms = synonymsOf(await read<Record<string, string>>(raw, 'aliases'))
    const owners = ownersOf(wiki)
    const forms = await read<Record<string, string[]>>(raw, 'forms')
    const works = (await read<Tag[]>(raw, 'works')).filter((tag) => !tag.is_deprecated && !META.has(tag.name))
    const renamed = await read<Record<string, string>>(raw, 'renames')
    const origins = await read<Record<string, string[]>>(raw, 'origins')
    const originsOf = linkedTo(works, renamed)
    for (const tag of tags) {
      if (tag.is_deprecated) continue
      const others = wiki.get(tag.name) ?? []
      const from = originsOf(origins[tag.name] ?? [])
      yield entryOf(tag, synonyms.get(tag.name) ?? [], others, owners, forms[tag.name] ?? [], from)
    }
    const renames = synonymsOf(renamed)
    const casts = await read<Record<string, string[]>>(raw, 'casts')
    const rosters = await read<Record<string, string[]>>(raw, 'rosters')
    const castOf = linkedTo(tags, await read<Record<string, string>>(raw, 'aliases'))
    const lines = await read<Record<string, string[]>>(raw, 'lines')
    const titles = new Map(Object.entries(await read<Record<string, string[]>>(raw, 'titles')))
    const bases = new Map<string, number>()
    for (const tag of works) {
      const key = flat(qualifiers(display(tag.name)).base)
      bases.set(key, (bases.get(key) ?? 0) + 1)
    }
    const plain = (text: string, own: string) => {
      const { base, quals } = qualifiers(text)
      if (quals.length === 0 || !base) return text
      const key = flat(base)
      const count = bases.get(key) ?? 0
      return count === 0 || (key === own && count === 1) ? base : text
    }
    for (const tag of works) {
      const others = (titles.get(tag.name) ?? []).map(display).filter(usable)
      const own = flat(qualifiers(display(tag.name)).base)
      const link = [...new Set([display(tag.name), ...others].map((text) => plain(text, own)))]
      const names: Name[] = [{ text: display(tag.name), kind: 'main' }]
      const main = plain(display(tag.name), own)
      if (main !== display(tag.name)) names.push({ text: main, kind: 'main' })
      for (const text of others) {
        const lang = langOf(text)
        names.push(lang ? { text, lang, kind: 'synonym' } : { text, kind: 'synonym' })
      }
      const entry: Entry = {
        id: ref('danbooru', tag.name),
        kind: 'work',
        attach: true,
        family: true,
        names,
        rank: tag.post_count,
      }
      const olds = renames.get(tag.name)
      if (olds) entry.refs = refsOf(olds)
      const broader = lines[tag.name]
      if (broader) entry.within = refsOf(broader)
      if (link.length > 0) entry.link = link
      const links = casts[tag.name] ?? []
      const cast = castOf([...links, ...links.flatMap((page) => rosters[page] ?? [])])
      if (cast.length > 0) entry.cast = refsOf(cast)
      yield entry
    }
  },
} satisfies Source
