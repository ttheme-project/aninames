import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import fc from 'fast-check'
import { type Rows, View } from '../src/client/chunks.ts'
import {
  BOOK,
  CHARACTER,
  chunkOf,
  FORMAT,
  KEY_TABLES,
  type KeyRow,
  pack,
  present,
  readManifest,
} from '../src/client/format.ts'
import { decode, Names } from '../src/client/names.ts'
import { compare } from '../src/client/order.ts'
import { fileSource, httpSource } from '../src/client/source.ts'
import { Writer } from '../src/files.ts'
import { reversed } from '../src/text.ts'

const GEN = '0123456789ab'

test('keys sort by code point like SQLite and UTF-8 bytes, not by UTF-16 unit', () => {
  const words = ['\u{1F600}', '￿', '', 'z', '\u{10000}', '퟿', 'ア', '']
  const bytes = [...words].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
  expect([...words].sort(compare)).toEqual(bytes)
  expect(compare('', '\u{1F600}')).toBeLessThan(0)
  expect(compare('￿', '\u{10000}')).toBeLessThan(0)
  expect('\u{1F600}' < '').toBe(true)
})

test('whatever a file holds, the client reads rows of the shape it expects or refuses it, and never inflates past its limit', () => {
  const path = `${GEN}/unlicensed/flat/0.json.gz`
  fc.assert(
    fc.property(
      fc.oneof(fc.jsonValue(), fc.array(fc.array(fc.jsonValue(), { maxLength: 4 }), { maxLength: 9 })),
      (value) => {
        let rows: Rows | undefined
        try {
          rows = decode(path, gzipSync(JSON.stringify(value) ?? 'null'))
        } catch (error) {
          expect((error as Error).message).toStartWith('aninames:')
          return
        }
        for (const row of rows as KeyRow[]) {
          expect(typeof row[0]).toBe('string')
          expect(row.slice(1, 7).every((cell) => Number.isSafeInteger(cell))).toBe(true)
          expect(row[1]).toBeGreaterThanOrEqual(0)
          expect(row[8] === undefined || row[8].every((cell) => Number.isSafeInteger(cell) && cell >= 0)).toBe(true)
        }
      },
    ),
    { numRuns: 500 },
  )
  const chunk = JSON.stringify(chunkOf([['a', 0, 1000, 8, 0, 0, 0]], false))
  expect(decode(path, gzipSync(chunk))).toHaveLength(1)
  const bomb = Buffer.alloc(65 * 2 ** 20, ' ')
  bomb.write(chunk.slice(0, -1))
  bomb.write(']', bomb.length - 1)
  expect(() => decode(path, gzipSync(bomb, { level: 1 }))).toThrow('is not a chunk file')
})

test('a file larger than the limit is refused while it streams, whatever its headers say', async () => {
  let sent = 0
  const large = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= 100 * 2 ** 20) return controller.close()
      sent += 2 ** 20
      controller.enqueue(new Uint8Array(2 ** 20))
    },
  })
  const source = httpSource('https://names.example', {
    fetch: (async () => new Response(large)) as unknown as typeof fetch,
  })
  await expect(source.file(`${GEN}/unlicensed/flat/0.json.gz`)).rejects.toThrow('is larger than')
  expect(sent).toBeLessThan(70 * 2 ** 20)
})

test('range lookups find equal keys that straddle chunk files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
  try {
    const keys = ['a', 'b', 'b', 'b', 'b', 'b', 'c', 'd']
    const flat = new Writer(join(dir, GEN, 'unlicensed', 'flat'), 45)
    keys.forEach((key, eid) => {
      flat.add([key, eid, 1000, 8, 0, 0, 0], key)
    })
    flat.flush()
    const entity = new Writer(join(dir, GEN, 'unlicensed', 'entity'), 120, { numbered: true })
    for (let eid = 0; eid < 6; eid++) {
      const id = `c/x:${eid}`
      entity.add([eid, id, [[`name ${eid}`, 'en', 0, 0]], [], [], [], 0, 0, 0, 0], id, eid)
    }
    entity.flush()
    const empty = pack([])
    const tables = Object.fromEntries(KEY_TABLES.map((table) => [table, empty]))
    const layers = { unlicensed: { ...tables, flat: flat.packed(), entity: entity.packed() } }
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({ aninames: FORMAT, built: '', generation: GEN, chunk: 32_768, layers }),
    )
    const source = fileSource(dir)
    const manifest = readManifest(await source.manifest())
    expect(manifest.layers.get('unlicensed')?.keys.flat.bounds).toEqual(['', 'b', 'b', 'c'])
    const loaded = new Map<string, Rows>()
    const settle = async <T>(read: (view: View) => T): Promise<T> => {
      for (;;) {
        const view = new View(manifest, ['unlicensed'], (path) => loaded.get(path))
        const value = read(view)
        if (view.wanted.size === 0) return value
        for (const path of view.wanted) loaded.set(path, decode(path, await source.file(path)))
      }
    }
    const eids = (rows: KeyRow[]) => rows.map((row) => row[1])
    expect(eids(await settle((view) => view.keys('flat', { low: 'b', high: 'b' })))).toEqual([1, 2, 3, 4, 5])
    expect(eids(await settle((view) => view.keys('flat', { low: 'a', high: 'b' })))).toEqual([0, 1, 2, 3, 4, 5])
    expect(eids(await settle((view) => view.keys('flat', { low: 'a', high: 'c', open: true })))).toEqual([
      1, 2, 3, 4, 5,
    ])
    expect(eids(await settle((view) => view.keys('flat', { low: 'c', high: 'c' })))).toEqual([6])
    expect(await settle((view) => view.keys('flat', { low: 'bb', high: 'bb' }))).toEqual([])
    expect(eids(await settle((view) => view.keys('flat', { low: 'b', high: 'z', open: true, spans: 1 })))).toEqual([])
    expect(eids(await settle((view) => view.keys('flat', { low: 'b', high: 'z', open: true, spans: 2 })))).toEqual([
      6, 7,
    ])
    expect((await settle((view) => view.entity(3))).map((row) => row.id)).toEqual(['c/x:3'])
    expect((await settle((view) => view.byId('c/x:4'))).map((row) => row.eid)).toEqual([4])
    expect(await settle((view) => view.byId('c/x:9'))).toEqual([])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tagged finds the entities of a Danbooru tag whatever its punctuation and qualifier, with their refs and facts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
  try {
    const tag = new Writer(join(dir, GEN, 'unlicensed', 'tag'), 4096)
    tag.add(['pip', 1, 30, CHARACTER | present('unlicensed'), 0, 0, 0], 'pip')
    tag.add(['starfallharbor', 0, 40, present('unlicensed'), 0, 5, 0], 'starfallharbor')
    tag.add(['starfallharbor', 2, 120, present('unlicensed'), 0, 9, 0], 'starfallharbor')
    tag.flush()
    const entity = new Writer(join(dir, GEN, 'unlicensed', 'entity'), 4096, { numbered: true })
    const rows = [
      [
        0,
        'w/x:0',
        [['Starfall Harbor: The Movie', 'en', 1, 0]],
        [['starfall_harbor_(film)', 40]],
        [],
        [],
        0,
        5,
        0,
        0,
        [],
        null,
        [],
        2021,
        null,
        [],
        [],
        'group',
      ],
      [1, 'c/x:1', [['Pip', 'en', 0, 0]], [['pip_(starfall_harbor)', 30]], [[2, 'w/x:2']], [], 0, 0, 0, 0, []],
      [
        2,
        'w/x:2',
        [
          ['Starfall Harbor', 'en', 2, 0],
          ['Starfall Harbor', 'en', 1, 0],
        ],
        [['starfall_harbor', 120]],
        [],
        [],
        0,
        9,
        0,
        0,
        ['anilist:9', 'tmdb:tv/7'],
        null,
        ['JP'],
        2019,
        'anime',
        [],
        ['rhythm', 'vn'],
        null,
        'bangumi-2',
      ],
    ] as const
    for (const row of rows) entity.add([...row], row[1], row[0])
    entity.flush()
    const empty = pack([])
    const keys = Object.fromEntries(KEY_TABLES.map((table) => [table, empty]))
    const layers = { unlicensed: { ...keys, tag: tag.packed(), entity: entity.packed() } }
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({ aninames: FORMAT, built: '', generation: GEN, chunk: 32_768, layers }),
    )
    const names = new Names(fileSource(dir))
    const works = await names.tagged('Starfall-Harbor', { kind: 'work' })
    expect(works.map((found) => found.id)).toEqual(['w/x:2', 'w/x:0'])
    expect(works[0]?.refs).toEqual(['anilist:9', 'tmdb:tv/7'])
    expect(works.map((found) => [found.origin, found.year, found.medium])).toEqual([
      [['JP'], 2019, 'anime'],
      [[], 2021, null],
    ])
    expect(works[0]?.names).toEqual([{ text: 'Starfall Harbor', lang: 'en', kind: 'official' }])
    expect(works.map((found) => [found.genres, found.nature, found.family])).toEqual([
      [['rhythm', 'vn'], null, 'bangumi-2'],
      [[], 'group', null],
    ])
    expect((await names.tagged('pip_(anything)')).map((found) => found.id)).toEqual(['c/x:1'])
    expect(await names.tagged('pip', { kind: 'work' })).toEqual([])
    expect(await names.tagged('starfall')).toEqual([])
    expect((await names.tagged('starfall', { prefix: true })).map((found) => found.id)).toEqual(['w/x:2', 'w/x:0'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cast lists the characters at home in a tag by role before posts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
  try {
    const here = CHARACTER | present('unlicensed')
    const home = new Writer(join(dir, GEN, 'unlicensed', 'home'), 4096)
    for (const row of [
      ['starfallharbor', 1, 50, here, 0, 4, 0, 1],
      ['starfallharbor', 5, 900, here, 0, 9, 0, 2],
      ['tidepoolacademy', 3, 80, here, 0, 7, 0, 1],
    ])
      home.add(row, row[0] as string)
    home.flush()
    const entity = new Writer(join(dir, GEN, 'unlicensed', 'entity'), 4096, { numbered: true })
    for (const row of [
      [1, 'c/x:1', [['Pip', 'en', 0, 0]], [['pip_(starfall_harbor)', 50]], [], [], 0, 4, 0, 0, [], 'starfall_harbor'],
      [
        3,
        'c/x:3',
        [['Wren', 'en', 0, 0]],
        [['wren_(tidepool_academy)', 80]],
        [],
        [],
        0,
        7,
        0,
        0,
        [],
        'tidepool_academy',
      ],
      [5, 'c/x:5', [], [['doodle_pip_(starfall_harbor)', 900]], [], [], 0, 9, 0, 0, [], 'starfall_harbor'],
    ] as const)
      entity.add([...row], row[1], row[0])
    entity.flush()
    const empty = pack([])
    const keys = Object.fromEntries(KEY_TABLES.map((table) => [table, empty]))
    const unlicensed = { ...keys, tag: empty, home: home.packed(), entity: entity.packed() }
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({ aninames: FORMAT, built: '', generation: GEN, chunk: 32_768, layers: { unlicensed } }),
    )
    const names = new Names(fileSource(dir))
    expect((await names.cast('Starfall Harbor')).map((found) => [found.id, found.role])).toEqual([
      ['c/x:1', 'support'],
      ['c/x:5', 'minor'],
    ])
    expect((await names.cast('starfall_harbor', { limit: 1 })).map((found) => found.id)).toEqual(['c/x:1'])
    expect((await names.cast('tidepool_academy')).map((found) => [found.id, found.home])).toEqual([
      ['c/x:3', 'tidepool_academy'],
    ])
    expect((await names.lookup(['c/x:3']))[0]?.home).toBe('tidepool_academy')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a work of the family its key row names stays below a seed that is not a book, and an anime passes its manga', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
  try {
    const here = present('unlicensed')
    const flat = new Writer(join(dir, GEN, 'unlicensed', 'flat'), 4096)
    flat.add(['starfall', 0, 1000, here | BOOK, 500, 500, 0], 'starfall')
    flat.add(['starfall', 4, 1000, here, 500, 500, 0, 0], 'starfall')
    flat.add(['starfalltrailer', 1, 1000, here, 900, 900, 8, 0], 'starfalltrailer')
    flat.add(['tidepool', 2, 1000, here | BOOK, 500, 500, 0], 'tidepool')
    flat.add(['tidepoolanime', 3, 1000, here, 900, 900, 8, 2], 'tidepoolanime')
    flat.flush()
    const entity = new Writer(join(dir, GEN, 'unlicensed', 'entity'), 4096, { numbered: true })
    const work = (eid: number, name: string, standing: number, extra: number, medium: string) => [
      eid,
      `w/x:${eid}`,
      [[name, 'en', 1, 0]],
      [],
      [],
      [],
      standing,
      standing,
      extra,
      0,
      [],
      null,
      [],
      2020,
      medium,
    ]
    for (const row of [
      work(0, 'Starfall', 500, 0, 'manga'),
      work(1, 'Starfall Trailer', 900, 8, 'anime'),
      work(2, 'Tidepool', 500, 0, 'manga'),
      work(3, 'Tidepool Anime', 900, 8, 'anime'),
      work(4, 'Starfall', 500, 0, 'game'),
    ])
      entity.add(row, row[1] as string, row[0] as number)
    entity.flush()
    const empty = pack([])
    const keys = Object.fromEntries(KEY_TABLES.map((table) => [table, empty]))
    const layers = { unlicensed: { ...keys, flat: flat.packed(), entity: entity.packed() } }
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({ aninames: FORMAT, built: '', generation: GEN, chunk: 32_768, layers }),
    )
    const names = new Names(fileSource(dir))
    expect((await names.search('starfall', { kind: 'work' })).map((found) => found.id)).toEqual([
      'w/x:0',
      'w/x:4',
      'w/x:1',
    ])
    expect((await names.search('tidepool', { kind: 'work' })).map((found) => found.id)).toEqual(['w/x:3', 'w/x:2'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a name mistyped at its start is found by its end, far from where it sorts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
  try {
    const here = present('unlicensed')
    const words = ['frieren', 'gamma', 'hotel', 'india', 'juliet', 'kilo', 'lima', 'mike', 'oscar', 'papa', 'quebec']
    const rows = words.map((word, eid): KeyRow => [word, eid, 1000, here, 0, 0, 0])
    const flat = new Writer(join(dir, GEN, 'unlicensed', 'flat'), 60)
    for (const row of rows) flat.add([...row], row[0])
    flat.flush()
    const tail = new Writer(join(dir, GEN, 'unlicensed', 'tail'), 60)
    const backwards = rows.map(([word, ...rest]): KeyRow => [reversed(word), ...rest])
    for (const row of backwards.sort((a, b) => compare(a[0], b[0]))) tail.add([...row], row[0])
    tail.flush()
    const entity = new Writer(join(dir, GEN, 'unlicensed', 'entity'), 4096, { numbered: true })
    words.forEach((word, eid) => {
      entity.add([eid, `w/x:${eid}`, [[word, 'en', 0, 0]], [], [], [], 0, 0, 0, 0, []], `w/x:${eid}`, eid)
    })
    entity.flush()
    const empty = pack([])
    const keys = Object.fromEntries(KEY_TABLES.map((table) => [table, empty]))
    const layers = {
      unlicensed: { ...keys, flat: flat.packed(), tail: tail.packed(), entity: entity.packed() },
    }
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({ aninames: FORMAT, built: '', generation: GEN, chunk: 32_768, layers }),
    )
    expect(flat.keys.length).toBeGreaterThan(4)
    const names = new Names(fileSource(dir))
    for (const typed of ['rfieren', 'trieren', 'rieren']) {
      const found = await names.search(typed, { kind: 'work' })
      expect(found.map((card) => [card.id, card.match])).toEqual([['w/x:0', 'typo']])
    }
    expect((await names.search('quebex', { kind: 'work' })).map((card) => card.id)).toEqual(['w/x:10'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tagged lists a family head before the rest of its family, whatever their popularity', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
  try {
    const here = present('unlicensed')
    const tag = new Writer(join(dir, GEN, 'unlicensed', 'tag'), 4096)
    tag.add(['starfall', 0, 500, here, 0, 100, 0], 'starfall')
    tag.add(['starfall', 1, 500, here, 0, 900, 0, 1], 'starfall')
    tag.flush()
    const entity = new Writer(join(dir, GEN, 'unlicensed', 'entity'), 4096, { numbered: true })
    for (const eid of [0, 1]) {
      const row = [eid, `w/x:${eid}`, [[`Starfall ${eid}`, 'en', 1, 0]], [['starfall', 500]], [], [], 0, 0, 0, 0, []]
      entity.add(row, row[1] as string, eid)
    }
    entity.flush()
    const empty = pack([])
    const keys = Object.fromEntries(KEY_TABLES.map((table) => [table, empty]))
    const layers = { unlicensed: { ...keys, tag: tag.packed(), entity: entity.packed() } }
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({ aninames: FORMAT, built: '', generation: GEN, chunk: 32_768, layers }),
    )
    const names = new Names(fileSource(dir))
    expect((await names.tagged('starfall', { kind: 'work' })).map((found) => found.id)).toEqual(['w/x:0', 'w/x:1'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
