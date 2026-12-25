import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Kept, parserOf, planOf } from '../src/kept.ts'
import { downloadChanged, versionHeld, versionOf } from '../src/net.ts'

const dirs: string[] = []

const temp = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aninames-kept-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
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
