import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { type Range, type Reader, View } from '../src/client/chunks.ts'
import { search } from '../src/client/engine.ts'
import {
  ADULT,
  BOOK,
  CHARACTER,
  chunkOf,
  FORMAT,
  KEY_TABLES,
  type KeyRow,
  type KeyTable,
  MAIN,
  pack,
  present,
  readChunk,
  readManifest,
  readRows,
} from '../src/client/format.ts'
import { decode } from '../src/client/names.ts'
import { compare } from '../src/client/order.ts'
import { Writer } from '../src/files.ts'
import { flat } from '../src/text.ts'
import { Union } from '../src/union.ts'
import { hangul, syllable, text } from './arbitrary.ts'

const GEN = '0123456789ab'
const HERE = present('unlicensed')

const utf8 = (a: string, b: string) => Math.sign(Buffer.compare(Buffer.from(a), Buffer.from(b)))

test('compare orders well-formed strings by code point, as UTF-8 bytes and SQLite do', () => {
  for (let unit = 0; unit < 0xffff; unit++) {
    const step = Math.sign(compare(String.fromCharCode(unit), String.fromCharCode(unit + 1)))
    expect([unit, step]).toEqual([unit, unit === 0xdfff ? 1 : -1])
  }
  expect(compare('\u{ffff}', '\u{10000}')).toBeLessThan(0)
  fc.assert(fc.property(text(), text(), (a, b) => Math.sign(compare(a, b)) === utf8(a, b)))
  const db = new Database(':memory:')
  db.run('CREATE TABLE t (s TEXT)')
  fc.assert(
    fc.property(fc.array(text(6), { maxLength: 30 }), (words) => {
      db.run('DELETE FROM t')
      const insert = db.prepare('INSERT INTO t VALUES (?)')
      for (const word of words) insert.run(word)
      const sorted = db.query<{ s: string }, []>('SELECT s FROM t ORDER BY s').all()
      expect(sorted.map((row) => row.s)).toEqual([...words].sort(compare))
    }),
  )
  db.close()
})

const keyRow = fc.tuple(text(), fc.nat(5000), fc.nat(1000), fc.nat(255), fc.nat(1000), fc.nat(1000), fc.nat(12))

test('a chunk reads back the rows it was cut from, whatever their lengths', () => {
  const kin = fc.option(fc.oneof(fc.nat(5000), fc.array(fc.nat(5000), { minLength: 1, maxLength: 3 })), {
    nil: undefined,
  })
  fc.assert(
    fc.property(fc.array(fc.tuple(keyRow, kin), { maxLength: 20 }), (made) => {
      const rows = made.map(([row, family]) => (family === undefined ? [...row] : [...row, family]))
      const text = JSON.stringify(chunkOf(rows, false))
      expect(readChunk('flat', JSON.parse(text))).toEqual(readRows('flat', rows) as KeyRow[])
    }),
  )
})

interface Site {
  dir: string
  view: View
}

function site(rows: KeyRow[], target: number, entities: [eid: number, id: string][] = [], entityTarget = 4096): Site {
  const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
  const flatWriter = new Writer(join(dir, GEN, 'unlicensed', 'flat'), target)
  for (const row of rows) flatWriter.add([...row], row[0])
  flatWriter.flush()
  const entity = new Writer(join(dir, GEN, 'unlicensed', 'entity'), entityTarget, { numbered: true })
  for (const [eid, id] of entities) entity.add([eid, id, [[id, 'en', 0, 0]], [], [], [], 0, 0, 0, 0], id, eid)
  entity.flush()
  const empty = pack([])
  const tables = Object.fromEntries(KEY_TABLES.map((table) => [table, empty]))
  const layers = { unlicensed: { ...tables, flat: flatWriter.packed(), entity: entity.packed() } }
  const manifest = readManifest(JSON.stringify({ aninames: FORMAT, built: '', generation: GEN, chunk: 32_768, layers }))
  const view = new View(manifest, ['unlicensed'], (path) => decode(path, readFileSync(join(dir, path))))
  return { dir, view }
}

const sortedRows = (keys: string[]): KeyRow[] =>
  [...keys].sort(compare).map((key, eid): KeyRow => [key, eid, 1000, HERE, 0, 0, 0])

const keyText = fc.string({ unit: fc.constantFrom('a', 'b', 'c', '가', '\u{20000}'), maxLength: 4 })

test('a range read over the files finds the rows a scan of them finds, cut anywhere, and a bounded read a prefix of them', () => {
  fc.assert(
    fc.property(
      fc.array(keyText, { maxLength: 40 }),
      fc.integer({ min: 20, max: 160 }),
      keyText,
      keyText,
      fc.boolean(),
      fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined }),
      (keys, target, x, y, open, spans) => {
        const rows = sortedRows(keys)
        const { dir, view } = site(rows, target)
        try {
          const [low, high] = compare(x, y) <= 0 ? [x, y] : [y, x]
          const inside = (key: string) =>
            open ? compare(key, low) > 0 && compare(key, high) < 0 : compare(key, low) >= 0 && compare(key, high) <= 0
          const wanted = rows.filter((row) => inside(row[0])).map((row) => row[1])
          const range: Range = { low, high, open, ...(spans === undefined ? {} : { spans }) }
          const got = view.keys('flat', range).map((row) => row[1])
          if (spans === undefined) expect(got).toEqual(wanted)
          else expect(wanted.slice(0, got.length)).toEqual(got)
        } finally {
          rmSync(dir, { recursive: true, force: true })
        }
      },
    ),
    { numRuns: 150 },
  )
})

test('every entity is found by its number and by its id, and no other', () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.nat(200), { maxLength: 30 }),
      fc.integer({ min: 40, max: 300 }),
      fc.nat(220),
      (picked, target, probe) => {
        const eids = [...picked].sort((a, b) => a - b)
        const entities = eids.map((eid): [number, string] => [eid, `c/x:${String(eid).padStart(4, '0')}`])
        const { dir, view } = site([], 64, entities, target)
        try {
          for (const [eid, id] of entities) {
            expect(view.entity(eid).map((row) => row.id)).toEqual([id])
            expect(view.byId(id).map((row) => row.eid)).toEqual([eid])
          }
          const absent = !eids.includes(probe)
          if (absent) {
            expect(view.entity(probe)).toEqual([])
            expect(view.byId(`c/x:${String(probe).padStart(4, '0')}`)).toEqual([])
          }
        } finally {
          rmSync(dir, { recursive: true, force: true })
        }
      },
    ),
    { numRuns: 100 },
  )
})

class Memory implements Reader {
  readonly wanted = new Set<string>()
  private readonly rows: KeyRow[]

  constructor(rows: KeyRow[]) {
    this.rows = [...rows].sort((a, b) => compare(a[0], b[0]) || a[1] - b[1])
  }

  keys(table: KeyTable, range: Range): KeyRow[] {
    if (table !== 'flat') return []
    const { low, high, open = false, limit = Number.POSITIVE_INFINITY, keep } = range
    const out: KeyRow[] = []
    for (const row of this.rows) {
      const above = compare(row[0], low)
      const below = compare(row[0], high)
      if (open ? above <= 0 || below >= 0 : above < 0 || below > 0) continue
      if (keep && !keep(row)) continue
      out.push(row)
      if (out.length >= limit) break
    }
    return out
  }

  near(): KeyRow[] {
    return []
  }

  ending(name: string): KeyRow[] {
    return this.rows.filter((row) => row[0] !== name && row[0].endsWith(name))
  }

  kin(family: number): KeyRow[] {
    return this.rows
      .filter((row) => !(row[3] & CHARACTER) && row[8]?.[0] === family)
      .map((row): KeyRow => [row[0], row[1], row[2], row[3], row[4], row[5], row[6]])
  }
}

test('a Korean name is found while its last syllable is typed, from its first consonant on', () => {
  fc.assert(
    fc.property(
      fc.array(hangul, { minLength: 1, maxLength: 3 }),
      fc.integer({ min: 0, max: 18 }),
      fc.integer({ min: 0, max: 20 }),
      fc.integer({ min: 0, max: 27 }),
      fc.array(hangul, { maxLength: 2 }),
      (head, initial, medial, final, rest) => {
        const last = syllable(initial, medial, final)
        const name = [...head, last, ...rest].join('')
        const typed = [head.join('') + 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'[initial]]
        if (final > 0) typed.push(head.join('') + syllable(initial, medial, 0))
        const view = new Memory([[flat(name), 0, 1000, HERE | CHARACTER | MAIN, 0, 0, 0]])
        for (const query of typed) expect([query, search(view, query)?.map((hit) => hit.eid)]).toEqual([query, [0]])
      },
    ),
    { numRuns: 500 },
  )
})

const WORDS = ['star', 'fall', 'tide', 'pool', 'sky', 'starfall', 'skystar']

const worldOf = (most: number) =>
  fc
    .array(
      fc.record({
        character: fc.nat(9).map((n) => n < 3),
        names: fc.array(
          fc.record({
            words: fc.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 2 }),
            weight: fc.constantFrom(1000, 950, 920, 850, 600),
            main: fc.boolean(),
          }),
          { minLength: 1, maxLength: 3 },
        ),
        group: fc.nat(1),
        book: fc.nat(3).map((n) => n === 0),
        adult: fc.nat(4).map((n) => n === 0),
        rank: fc.nat(1000),
        standing: fc.nat(1000),
        extra: fc.nat(12),
      }),
      { minLength: 2, maxLength: most },
    )
    .map((entities) => {
      const heads = new Map<number, number>()
      entities.forEach((entity, eid) => {
        if (!entity.character && !heads.has(entity.group)) heads.set(entity.group, eid)
      })
      const rows: KeyRow[] = []
      entities.forEach((entity, eid) => {
        const family = heads.get(entity.group)
        const kin = family === undefined ? undefined : [family]
        const flags =
          HERE |
          (entity.character ? CHARACTER : 0) |
          (entity.adult ? ADULT : 0) |
          (!entity.character && entity.book ? BOOK : 0)
        for (const name of entity.names) {
          rows.push([
            flat(name.words.join(' ')),
            eid,
            name.weight,
            flags | (name.main ? MAIN : 0),
            entity.rank,
            entity.standing,
            entity.character ? 0 : entity.extra,
            undefined,
            kin,
          ])
        }
      })
      return rows
    })

const word = fc.constantFrom(...WORDS, 'stra', 'tid')

const query = fc.oneof(
  { arbitrary: word, weight: 3 },
  { arbitrary: fc.array(word, { minLength: 2, maxLength: 3 }).map((words) => words.join(' ')), weight: 2 },
)

test('a result lifted or read by another stays below it, and the search keeps to its kind and its adult choice', () => {
  fc.assert(
    fc.property(
      worldOf(12),
      query,
      fc.constantFrom(undefined, 'work' as const, 'character' as const),
      (rows, q, kind) => {
        const view = new Memory(rows)
        const hits = search(view, q, { limit: 60, ...(kind ? { kind } : {}) }) ?? []
        expect(search(view, q, { limit: 60, ...(kind ? { kind } : {}) })).toEqual(hits)
        const place = new Map(hits.map((hit, at) => [hit.eid, at]))
        for (const [at, hit] of hits.entries()) {
          if (kind) expect(hit.kind).toBe(kind)
          if (hit.seed === undefined) continue
          const above = place.get(hit.seed)
          if (above === undefined) continue
          expect([hit.eid, at > above, hits[above]?.seed]).toEqual([hit.eid, true, undefined])
        }
        const safe = search(view, q, { limit: 60, adult: false, ...(kind ? { kind } : {}) }) ?? []
        expect(safe.some((hit) => hit.adult)).toBe(false)
      },
    ),
    { numRuns: 3000 },
  )
})

test('a work whose whole name is the query lifts every work of its family whose name holds the query anywhere', () => {
  fc.assert(
    fc.property(worldOf(8), word, (rows, q) => {
      const wanted = flat(q)
      const found = new Set((search(new Memory(rows), q, { limit: 60 }) ?? []).map((hit) => hit.eid))
      const works = rows.filter((row) => !(row[3] & CHARACTER))
      const families = new Set(works.filter((row) => row[0] === wanted).map((row) => row[8]?.[0]))
      for (const row of works) {
        if (families.has(row[8]?.[0]) && row[0].includes(wanted))
          expect([row[0], found.has(row[1])]).toEqual([row[0], true])
      }
    }),
    { numRuns: 1000 },
  )
})

test('a query in Han or kana finds the names that end with it, spaced or not', () => {
  const name = fc.string({
    unit: fc.constantFrom(...'後藤ひとり山田リョウ伊地知虹夏喜多郁代'),
    minLength: 4,
    maxLength: 8,
  })
  fc.assert(
    fc.property(
      fc.array(name, { minLength: 1, maxLength: 6 }),
      fc.nat(),
      fc.nat(5),
      fc.array(fc.boolean()),
      (names, pick, cut, spaced) => {
        const rows = names.map((text, eid): KeyRow => [flat(text), eid, 1000, HERE | CHARACTER | MAIN, 0, 0, 0])
        const target = rows[pick % rows.length] as KeyRow
        const chars = [...target[0]]
        const ending = chars.slice(Math.min(cut + 1, chars.length - 3))
        if (ending.length < 3 || ending.length === chars.length) return
        const query = ending.map((ch, at) => (spaced[at] ? `${ch} ` : ch)).join('')
        expect((search(new Memory(rows), query, { limit: 60 }) ?? []).map((hit) => hit.eid)).toContain(target[1])
      },
    ),
    { numRuns: 500 },
  )
})

test('a group never holds two anchors, and holds what its accepted joins tie together', () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.nat(9), fc.nat(9)), { maxLength: 30 }),
      fc.uniqueArray(fc.nat(9), { maxLength: 4 }),
      (joins, anchors) => {
        const anchored = new Set(anchors.map(String))
        const union = new Union((key) => anchored.has(key))
        const groups = new Map<string, Set<string>>()
        const groupOf = (key: string) => groups.get(key) ?? new Set([key])
        let refused = 0
        for (const [a, b] of joins) {
          const [x, y] = [String(a), String(b)]
          const merged = new Set([...groupOf(x), ...groupOf(y)])
          const held = [...merged].filter((key) => anchored.has(key))
          const accepted = union.union(x, y)
          expect(accepted).toBe(held.length <= 1)
          if (!accepted) {
            refused++
            continue
          }
          for (const key of merged) groups.set(key, merged)
        }
        expect(union.refused).toBe(refused)
        for (const [key, group] of groups) {
          for (const other of group) expect(union.find(other)).toBe(union.find(key))
          const anchor = [...group].find((member) => anchored.has(member))
          expect(union.anchorOf(key)).toBe(anchor)
        }
      },
    ),
    { numRuns: 500 },
  )
})
