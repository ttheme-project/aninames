import { afterEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Kept, keep, keptOf, parserOf, planOf, pull, refresh } from '../src/kept.ts'
import type { Source } from '../src/model.ts'
import { downloadChanged, noteAsked, receivedAt, versionHeld, versionOf } from '../src/net.ts'
import { rawDir, stagePath } from '../src/stage.ts'

const dirs: string[] = []

const temp = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aninames-kept-'))
  dirs.push(dir)
  return dir
}

const { ANINAMES_CACHE, CI } = process.env

const restore = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

afterEach(async () => {
  restore('ANINAMES_CACHE', ANINAMES_CACHE)
  restore('CI', CI)
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true })
})

test('a source is kept for a week, then only while its server has nothing newer, and never past its parser', () => {
  const time = Date.parse('2026-12-20T00:00:00Z')
  const kept: Kept = { fetched: '2026-12-14T00:00:00Z', parser: 'a', entries: 1, version: 'v1' }
  const now = { parser: 'a', time, days: 7, version: undefined, local: false }
  expect(planOf(kept, now)).toBe('keep')
  expect(planOf(kept, { ...now, parser: 'b', version: 'v1' })).toBe('fetch')
  expect(planOf(kept, { ...now, local: true })).toBe('fetch')
  expect(planOf(undefined, now)).toBe('fetch')
  expect(planOf(kept, { ...now, days: 0, version: 'v1' })).toBe('touch')
  expect(planOf(kept, { ...now, days: 0, version: 'v2' })).toBe('fetch')
  expect(planOf({ ...kept, version: undefined }, { ...now, days: 0 })).toBe('fetch')
})

test('a parser is its module and all it imports, but not what only gives it a type', async () => {
  const dir = await temp()
  const entry = join(dir, 'source.ts')
  await Bun.write(
    entry,
    "import { trim } from './text.ts'\nimport type { Entry } from './model.ts'\nexport const at = (e: Entry) => trim(e)\n",
  )
  await Bun.write(join(dir, 'text.ts'), 'export const trim = (text: unknown) => text\n')
  await Bun.write(join(dir, 'model.ts'), 'export type Entry = string\n')
  const before = await parserOf(entry)
  await Bun.write(join(dir, 'model.ts'), 'export type Entry = number\n')
  expect(await parserOf(entry)).toBe(before)
  await Bun.write(join(dir, 'text.ts'), 'export const trim = (text: unknown) => String(text)\n')
  expect(await parserOf(entry)).not.toBe(before)
})

test('a file is sent again only when its server has another, and its version is the one held', async () => {
  let [etag, sent] = ['"1"', 0]
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304 })
      if (req.method === 'GET') sent++
      return new Response(`file ${etag}`, { headers: { etag } })
    },
  })
  try {
    const url = `${server.url}dump`
    const path = join(await temp(), 'dump')
    const old = new Date(Date.now() - 9 * 86_400_000)
    await downloadChanged(url, path, 7)
    await utimes(path, old, old)
    await downloadChanged(url, path, 7)
    expect([sent, await versionHeld([path])]).toEqual([1, '"1"'])
    etag = '"2"'
    await downloadChanged(url, path, 7)
    expect([sent, await versionOf([url]), await versionHeld([path])]).toEqual([1, '"2"', '"1"'])
    await downloadChanged(url, path, 0)
    expect([sent, await Bun.file(path).text(), await versionHeld([path])]).toEqual([2, 'file "2"', '"2"'])
    await rm(`${path}.etag`)
    expect(await versionHeld([path])).toBeUndefined()
  } finally {
    await server.stop(true)
  }
})

const DAY = 86_400_000

const source = (name: string, answer: () => string) => {
  const path = () => join(rawDir({ name } as Source), 'answer')
  const made: Source = {
    name,
    layer: 'unlicensed',
    license: '',
    async fetch() {
      await Bun.write(path(), answer())
    },
    received: () => receivedAt(path()),
    async *stage() {
      yield { id: 'anissia:1', names: [{ text: await Bun.file(path()).text(), kind: 'official' }] }
    },
  }
  return { made, path }
}

const down = () => {
  throw new Error('aninames: answered 503')
}

test('an answer is old once its question is another, and as old as its file', async () => {
  const path = join(await temp(), 'answer')
  expect(await receivedAt(path)).toBe(0)
  await Bun.write(path, 'answer')
  const then = new Date(Date.now() - 2 * DAY)
  await utimes(path, then, then)
  expect(await receivedAt(path, 'who?')).toBe(0)
  await noteAsked(path, 'who?')
  expect(await receivedAt(path, 'who?')).toBe(then.getTime())
  expect(await receivedAt(path, 'who else?')).toBe(0)
})

test('a source that does not answer keeps its last parse, still as old as it is, and is asked again', async () => {
  process.env.ANINAMES_CACHE = await temp()
  let answer = () => 'first'
  const { made, path } = source('fribb', () => answer())
  await refresh([made], 7)
  const old = new Date(Date.now() - 9 * DAY)
  await utimes(path(), old, old)
  await refresh([{ ...made, fetch: async () => {} }], 0)
  expect((await keptOf('fribb'))?.fetched).toBe(old.toISOString())
  answer = down
  await refresh([made], 7)
  expect((await keptOf('fribb'))?.fetched).toBe(old.toISOString())
  answer = () => 'second'
  await refresh([made], 7)
  expect(await Bun.file(stagePath('fribb')).text()).toContain('second')
})

test('raw files that were kept are parsed by a new parser when their source is down, and others are not', async () => {
  process.env.ANINAMES_CACHE = await temp()
  for (const name of ['anissia', 'fribb']) {
    const { made } = source(name, () => 'first')
    await refresh([made], 7)
    const list = Bun.file(stagePath(name).replace(/l$/, ''))
    await Bun.write(list, JSON.stringify({ ...(await list.json()), parser: 'older' }))
    const again = refresh([source(name, down).made], 7)
    if (name === 'anissia') expect(await again).toBeUndefined()
    else await expect(again).rejects.toThrow('503')
  }
  expect((await keptOf('anissia'))?.parser).not.toBe('older')
})

test('a pull that broke off is taken up again, tries an asset more than once, and stops only a person', async () => {
  const [here, there, release] = [await temp(), await temp(), await temp()]
  process.env.ANINAMES_CACHE = there
  await refresh([source('anissia', () => 'answer').made], 7)
  await keep(release)
  process.env.ANINAMES_CACHE = here
  let failing = 1
  let broken = 'anissia.jsonl.zst'
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const name = new URL(req.url).pathname.slice(1)
      if (name === broken && failing-- > 0) return new Response(null, { status: 502 })
      const file = Bun.file(join(release, name))
      return (await file.exists()) ? new Response(file) : new Response(null, { status: 404 })
    },
  })
  const from = server.url.href.replace(/\/$/, '')
  const raw = Bun.file(join(here, 'raw', 'anissia', 'answer'))
  try {
    delete process.env.CI
    broken = 'anissia.tar.gz'
    failing = 99
    await expect(pull(from, 0)).rejects.toThrow('pull missed anissia')
    await pull(from, 0).catch(() => undefined)
    expect(await keptOf('anissia')).toBeUndefined()
    process.env.CI = 'true'
    await pull(from, 0)
    delete process.env.CI
    failing = 1
    await pull(from, 0)
    expect([await raw.text(), (await keptOf('anissia'))?.entries]).toEqual(['answer', 1])
    await rm(join(here, 'raw'), { recursive: true })
    await mkdir(join(here, 'raw'))
    await pull(from, 0)
    expect(await raw.text()).toBe('answer')
  } finally {
    await server.stop(true)
  }
})
