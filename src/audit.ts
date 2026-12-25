import { Database } from 'bun:sqlite'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LEADING } from './alone.ts'
import { FORMAT, manifestPaths, readManifest } from './client/format.ts'
import { decode, Names } from './client/names.ts'
import { fileSource, httpSource, type Source } from './client/source.ts'
import { majorsOf, readCopyrights, shareOf } from './copyrights.ts'
import { lineages } from './eval.ts'
import { LAYERS, SPINE } from './model.ts'
import { dated } from './pack.ts'
import { FROZEN, type Frozen, forms, workOf } from './probe.ts'
import { Index } from './search.ts'
import { pick } from './sources/index.ts'

const TABLES = [
  'entities',
  'names',
  'refs',
  'lineage',
  'works',
  'related',
  'homes',
  'copyrights',
  'ranks',
  'adults',
] as const

const MOST_LOST = 0.1

const LEAST_KEPT = 0.99

const LEAST_TAGS = 0.95

const MOST_WRONG_HOMES = 5

const LEAST_RIGHT_HOMES = 130

const LEAST_LINEAGES = 0.9

const LEADS_READ = 60

const LEAST_FIRST = 0.88

const LEAST_SHOWN = 0.85

const COUNTED_SERIES = 100

const COUNTED_POSTS = 20

const MOST_DAYS_BEHIND = 14

export type Stats = Record<string, number | string>

export function statsOf(dir: string): Stats {
  const stats: Stats = {}
  for (const layer of LAYERS) {
    const path = join(dir, `${layer}.sqlite`)
    if (!existsSync(path)) continue
    const db = new Database(path, { readonly: true })
    for (const table of TABLES) {
      const row = db.query<{ count: number }, []>(`SELECT count(*) AS count FROM ${table}`).get()
      stats[`${layer}.${table}`] = row?.count ?? 0
    }
    db.close()
  }
  return stats
}

export function lostFrom(before: Stats, after: Stats): string[] {
  return Object.entries(before).flatMap(([key, count]) => {
    const now = after[key] ?? 0
    return typeof count === 'number' && typeof now === 'number' && now < count * (1 - MOST_LOST)
      ? [`${key} fell from ${count} to ${now}`]
      : []
  })
}

function brokenFiles(site: string, paths: Iterable<string>): string[] {
  return [...paths].flatMap((path) => {
    const file = join(site, path)
    if (!existsSync(file)) return [`${path} is missing`]
    try {
      decode(path, new Uint8Array(readFileSync(file)))
      return []
    } catch {
      return [`${path} is not a chunk file`]
    }
  })
}

async function lostIds(dir: string): Promise<string[]> {
  const chosen = (await Bun.file(FROZEN).json()) as Frozen
  const ids = Object.values(chosen).flatMap((bands) => Object.values(bands).flat())
  const db = new Database(join(dir, 'unlicensed.sqlite'), { readonly: true })
  const has = db.query<{ id: string }, [string]>('SELECT id FROM entities WHERE id = ?')
  const lost = ids.filter((id) => !has.get(id))
  db.close()
  return lost.length > ids.length * (1 - LEAST_KEPT) ? [`${lost.length} of ${ids.length} sampled ids are gone`] : []
}

export async function brokenRules(dir: string): Promise<string[]> {
  const db = new Database(join(dir, `${SPINE}.sqlite`), { readonly: true })
  const others = LAYERS.filter((layer) => layer !== SPINE && existsSync(join(dir, `${layer}.sqlite`)))
  for (const layer of others) db.run(`ATTACH DATABASE ? AS ${layer}`, [join(dir, `${layer}.sqlite`)])
  const layerOf = new Map((await pick([])).map((source) => [source.name, source.layer]))
  const failed: string[] = []
  const check = (what: string, sql: string) => {
    const n = db.query<{ n: number }, []>(sql).get()?.n ?? 0
    if (n > 0) failed.push(`${n} ${what}`)
  }
  for (const layer of [SPINE, ...others]) {
    const at = layer === SPINE ? 'main' : layer
    const own = [...layerOf].flatMap(([name, of]) => (of === layer ? [`'${name}'`] : [])).join(', ')
    check(
      `names in ${layer} come from another layer`,
      `SELECT count(*) AS n FROM ${at}.names WHERE source NOT IN (${own})`,
    )
    check(
      `names in ${layer} are web addresses`,
      `SELECT count(*) AS n FROM ${at}.names WHERE text LIKE 'http://%' OR text LIKE 'https://%'`,
    )
    if (layer === SPINE) continue
    check(
      `entities ${layer} names are not ${SPINE} entities`,
      `SELECT count(DISTINCT entity) AS n FROM ${at}.names WHERE entity NOT IN (SELECT id FROM main.entities)`,
    )
    check(
      `homes in ${layer}`,
      `SELECT (SELECT count(*) FROM ${at}.homes) + (SELECT count(*) FROM ${at}.copyrights) AS n`,
    )
  }
  const refs = ['main', ...others].map((at) => `SELECT entity, ref FROM ${at}.refs`).join(' UNION ')
  check(
    'entities hold the id of another Bangumi entity of their kind',
    `SELECT count(*) AS n FROM (${refs}) r JOIN main.entities e ON e.id = substr(r.entity, 1, 2) || r.ref
     WHERE r.ref GLOB 'bangumi:*' AND e.id <> r.entity`,
  )
  check(
    'characters are adult or not against their works',
    `SELECT count(*) AS n FROM main.entities e WHERE e.kind = 'character' AND e.id NOT GLOB 'c/danbooru:*'
     AND (e.id IN (SELECT entity FROM main.adults)) <> (EXISTS (SELECT 1 FROM main.works w WHERE w.character = e.id)
       AND NOT EXISTS (SELECT 1 FROM main.works w WHERE w.character = e.id AND w.work NOT IN (SELECT entity FROM main.adults)))`,
  )
  check(
    'characters Bangumi lacks are adult or not against the works of their home',
    `WITH under AS (
       SELECT h.entity AS id, r.entity AS work FROM main.homes h JOIN main.refs r ON r.ref = 'danbooru:' || h.tag
       WHERE h.entity GLOB 'c/danbooru:*' AND r.entity GLOB 'w/bangumi:*'
       UNION SELECT h.entity, l.entity FROM main.homes h JOIN main.lineage l ON l.tag = h.tag
       WHERE h.entity GLOB 'c/danbooru:*' AND l.entity GLOB 'w/bangumi:*'),
     grown AS (SELECT id FROM under GROUP BY id HAVING min(work IN (SELECT entity FROM main.adults)) = 1)
     SELECT count(*) AS n FROM main.entities e WHERE e.id GLOB 'c/danbooru:*'
     AND (e.id IN (SELECT entity FROM main.adults)) <> (e.id IN (SELECT id FROM grown))`,
  )
  check(
    'ties between works run one way',
    'SELECT count(*) AS n FROM main.related r WHERE NOT EXISTS (SELECT 1 FROM main.related s WHERE s.work = r.other AND s.other = r.work)',
  )
  check(
    'entities are under a tag of their own',
    "SELECT count(*) AS n FROM main.lineage l JOIN main.refs r ON r.entity = l.entity AND r.ref = 'danbooru:' || l.tag",
  )
  check(
    'works or ties name no entity',
    `SELECT (SELECT count(*) FROM main.works WHERE work NOT IN (SELECT id FROM main.entities))
     + (SELECT count(*) FROM main.related WHERE work NOT IN (SELECT id FROM main.entities) OR other NOT IN (SELECT id FROM main.entities)) AS n`,
  )
  db.close()
  return failed
}

async function rows(file: string): Promise<string[][]> {
  const text = await Bun.file(join(import.meta.dirname, '..', 'tests', file)).text()
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'))
}

async function lostTags(dir: string): Promise<string[]> {
  const index = new Index(dir)
  const tags = await rows('ttheme.tsv')
  const lost = tags.filter(([tag]) => !index.resolve(`danbooru:${tag}`, 'character'))
  let right = 0
  let wrong = 0
  for (const [tag, want = ''] of await rows('homes.tsv')) {
    const id = index.resolve(`danbooru:${tag}`, 'character')
    const home = id && index.home(id)
    if (id && (home === want || index.copyrights(id).includes(want))) right++
    else if (home) wrong++
  }
  const { total, misses } = await lineages(index)
  index.close()
  return [
    ...(lost.length > tags.length * (1 - LEAST_TAGS)
      ? [`${lost.length} of ttheme's ${tags.length} tags attach nowhere`]
      : []),
    ...(wrong > MOST_WRONG_HOMES ? [`${wrong} of ttheme's homes are wrong`] : []),
    ...(right < LEAST_RIGHT_HOMES ? [`only ${right} of ttheme's homes are right`] : []),
    ...(misses.length > total * (1 - LEAST_LINEAGES)
      ? [`${misses.length} of ${total} checks of the franchises fail: ${misses.slice(0, 5).join('; ')}`]
      : []),
  ]
}

async function lostRanking(dir: string): Promise<string[]> {
  const chosen = (await Bun.file(FROZEN).json()) as Frozen
  const index = new Index(dir)
  let total = 0
  let first = 0
  for (const kind of ['work', 'character'] as const) {
    for (const id of Object.values(chosen[kind]).flat()) {
      const card = index.card(id)
      if (!card) continue
      for (const [, query] of forms(card, workOf(index, card))) {
        total++
        if (index.search(query, { kind, limit: 1 })[0]?.id === id) first++
      }
    }
  }
  index.close()
  console.log(`audit: ${first} of ${total} sampled queries find their entity first`)
  return first < total * LEAST_FIRST ? [`only ${first} of ${total} sampled queries find their entity first`] : []
}

export async function principals(dir: string): Promise<{ total: number; missing: string[] }> {
  const { characters, sizes } = await readCopyrights()
  const db = new Database(join(dir, `${SPINE}.sqlite`), { readonly: true })
  const shown = new Set(
    db
      .query<{ seat: string }, []>(
        `SELECT substr(r.ref, 10) || ' ' || s.tag AS seat FROM refs r
         JOIN (SELECT entity, tag FROM homes UNION SELECT entity, tag FROM copyrights) s ON s.entity = r.entity
         WHERE r.ref GLOB 'danbooru:*' AND r.entity GLOB 'c/*'`,
      )
      .all()
      .map(({ seat }) => seat),
  )
  db.close()
  const seats = [...characters].flatMap(([character, drawn]) =>
    drawn.posts < COUNTED_POSTS
      ? []
      : majorsOf(drawn)
          .filter((tag) => (sizes.get(tag) ?? 0) >= COUNTED_SERIES && shareOf(drawn, tag, sizes) >= LEADING)
          .map((tag) => `${character} ${tag}`),
  )
  return { total: seats.length, missing: seats.filter((seat) => !shown.has(seat)) }
}

async function lostPrincipals(dir: string): Promise<string[]> {
  const { total, missing } = await principals(dir)
  console.log(`audit: ${total - missing.length} of ${total} who take up a leading part of a series are in its cast`)
  return missing.length > total * (1 - LEAST_SHOWN)
    ? [`${missing.length} of ${total} who take up a leading part of a series are not in its cast`]
    : []
}

async function lostLeads(names: Client): Promise<string[]> {
  const failed: string[] = []
  for (const [tag = '', wanted = ''] of await rows('leads.tsv')) {
    const cast = await names.cast(tag, { adult: false, limit: LEADS_READ })
    const leads = new Set(cast.flatMap((member) => (member.role === 'lead' ? member.danbooru : [])))
    const lost = wanted.split(' ').filter((want) => !leads.has(want))
    if (lost.length > 0) failed.push(`${tag} lost the leads ${lost.join(' ')}`)
  }
  return failed
}

interface Card {
  id: string
  label: string
  kind: string
  names: { text: string; lang: string | null; kind: string }[]
  danbooru: string[]
  works: string[]
  medium: string | null
  role?: string
}

interface Client {
  search(query: string, options: { kind?: string; limit?: number; adult?: boolean }): Promise<Card[]>
  lookup(ids: string[]): Promise<Card[]>
  tagged(tag: string, options: { kind?: string; adult?: boolean }): Promise<Card[]>
  cast(tag: string, options: { adult?: boolean; limit?: number }): Promise<Card[]>
}

const BOCCHI = 'w/bangumi:328609'

const HITORI = 'c/bangumi:87968'

export async function contract(names: Client): Promise<string[]> {
  const failed: string[] = []
  const expect = (what: string, ok: boolean) => {
    if (!ok) failed.push(what)
  }
  const [work] = await names.search('ぼっち・ざ・ろっく', { kind: 'work', limit: 5, adult: false })
  expect('search finds a work by its Japanese name', work?.id === BOCCHI && work.medium === 'anime')
  const [person] = await names.search('고토 히토리', { kind: 'character', limit: 5 })
  expect('search finds a character by a Korean name', person?.id === HITORI && person.works.includes(BOCCHI))
  const looked = await names.lookup([BOCCHI])
  expect('lookup returns a card with names', looked[0]?.id === BOCCHI && (looked[0]?.names.length ?? 0) > 0)
  const works = await names.tagged('bocchi_the_rock!', { kind: 'work', adult: false })
  expect(
    'tagged finds the works of a copyright tag',
    works.some((card) => card.id === BOCCHI),
  )
  const drawn = await names.tagged('gotoh_hitori', { kind: 'character' })
  expect(
    'tagged finds a character by its tag',
    drawn.some((card) => card.id === HITORI),
  )
  const cast = await names.cast('bocchi_the_rock!', { adult: false, limit: 5 })
  expect('cast lists a lead first', cast[0]?.id === HITORI && cast[0]?.role === 'lead')
  return failed
}

export async function checkLive(url: string): Promise<number> {
  const failed = await contract(new Names(httpSource(url)) as unknown as Client)
  for (const what of failed) console.log(`::error::contract: ${what}`)
  console.log(`contract: ${failed.length === 0 ? `this client reads ${url}` : `${failed.length} wrong`}`)
  return failed.length
}

export async function audit(dir: string, previous?: string, published: readonly string[] = []): Promise<number> {
  const site = join(dir, 'site')
  const manifest = readManifest(readFileSync(join(site, 'manifest.json'), 'utf8'))
  const failed = brokenFiles(site, manifestPaths(manifest))
  const stats = statsOf(dir)
  for (const [name, day] of await dated(await pick([]))) {
    stats[`${name}.dated`] = day
    const behind = Math.floor((Date.parse(manifest.built) - Date.parse(day)) / 86_400_000)
    const aloud = behind > MOST_DAYS_BEHIND ? '::warning::' : ''
    console.log(`${aloud}audit: ${name}'s data is of ${day}, ${behind} days before the build`)
  }
  if (previous && existsSync(previous)) {
    failed.push(...lostFrom(JSON.parse(readFileSync(previous, 'utf8')) as Stats, stats))
  } else console.log('audit: no previous stats to compare with')
  failed.push(
    ...(await brokenRules(dir)),
    ...(await lostIds(dir)),
    ...(await lostTags(dir)),
    ...(await lostPrincipals(dir)),
    ...(await lostRanking(dir)),
  )
  const source: Source = fileSource(site)
  const names = new Names(source) as unknown as Client
  failed.push(...(await contract(names)).map((what) => `this client: ${what}`), ...(await lostLeads(names)))
  for (const client of published) {
    const { FORMAT: read } = (await import(join(client, 'lib', 'client', 'format.js'))) as { FORMAT: unknown }
    if (read !== FORMAT) {
      console.log(
        `::warning::audit: the client in ${client} reads format ${String(read)}; this site is format ${FORMAT}`,
      )
      continue
    }
    const { Names: Published, fileSource: filesOf } = (await import(join(client, 'lib', 'client', 'index.js'))) as {
      Names: new (source: Source) => Client
      fileSource: (dir: string) => Source
    }
    failed.push(...(await contract(new Published(filesOf(site)))).map((what) => `the client in ${client}: ${what}`))
  }
  writeFileSync(join(dir, 'release', 'stats.json'), `${JSON.stringify(stats, null, 1)}\n`)
  for (const what of failed) console.log(`::error::audit: ${what}`)
  console.log(`audit: ${failed.length === 0 ? 'nothing wrong' : `${failed.length} wrong`}`)
  return failed.length
}
