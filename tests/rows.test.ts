import { Database } from 'bun:sqlite'
import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { indexes, partsOf, schema } from '../src/build.ts'
import { View } from '../src/client/chunks.ts'
import { readManifest } from '../src/client/format.ts'
import { decode, Names } from '../src/client/names.ts'
import { fileSource } from '../src/client/source.ts'
import { chunk } from '../src/files.ts'
import { contextOf } from '../src/rows.ts'
import { Index } from '../src/search.ts'
import { flat, initials, latinKey, qualifiers, soundKeys } from '../src/text.ts'

function fixture(dir: string): Database {
  const db = new Database(join(dir, 'unlicensed.sqlite'), { create: true })
  schema(db)
  const entity = db.prepare('INSERT INTO entities (id, kind, medium, type) VALUES (?, ?, ?, ?)')
  const name = db.prepare(
    "INSERT INTO names (entity, ekind, text, lang, kind, source, flat, latin, variant, support) VALUES (?, ?, ?, 'en', 'main', 'bangumi', ?, ?, 0, 1)",
  )
  const add = (id: string, text: string, medium: string | null = null) => {
    const kind = id.startsWith('w/') ? 'work' : 'character'
    entity.run(id, kind, medium, medium === 'anime' ? 'TV' : null)
    name.run(id, kind, text, flat(text), latinKey(text))
  }
  add('w/x:1', 'Starfall', 'manga')
  add('w/x:2', 'Starfall Encore', 'anime')
  add('w/x:3', 'Tidepool', 'anime')
  add('w/x:4', 'New Starfall', 'anime')
  add('w/x:5', '星降る夜', 'anime')
  add('w/x:6', 'Gekijouban Starfall Re', 'anime')
  add('c/x:1', 'Pip')
  add('c/x:2', 'Pip')
  const tie = db.prepare('INSERT INTO related (work, other) VALUES (?, ?)')
  const ties: [string, string][] = [
    ['w/x:1', 'w/x:2'],
    ['w/x:2', 'w/x:4'],
    ['w/x:1', 'w/x:6'],
  ]
  for (const [a, b] of ties) {
    tie.run(a, b)
    tie.run(b, a)
  }
  const cast = db.prepare('INSERT INTO works (character, work) VALUES (?, ?)')
  cast.run('c/x:1', 'w/x:4')
  cast.run('c/x:2', 'w/x:3')
  db.run("INSERT INTO ranks (entity, rank) VALUES ('w/x:2', 0.9), ('w/x:1', 0.5), ('c/x:2', 0.8)")
  db.run("INSERT INTO meta (key, value) VALUES ('built', '2026-01-01T00:00:00.000Z')")
  indexes(db)
  return db
}

test('a work carries the first of its family and a character the families of its works', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
  try {
    const db = fixture(dir)
    const { eid, kin, score } = contextOf(new Map([['unlicensed', db]]))
    const at = (id: string) => eid.get(id) as number
    expect(kin.get(at('w/x:1'))).toEqual([at('w/x:1')])
    expect(kin.get(at('w/x:2'))).toEqual([at('w/x:1')])
    expect(kin.get(at('w/x:4'))).toEqual([at('w/x:1')])
    expect(kin.get(at('w/x:3'))).toBeUndefined()
    expect(kin.get(at('c/x:1'))).toEqual([at('w/x:1')])
    expect(kin.get(at('c/x:2'))).toEqual([at('w/x:3')])
    expect([score.book[at('w/x:1')], score.book[at('w/x:2')]]).toEqual([1, 0])
    db.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a franchise is found by its own name or a word of it first but not by the start of one, lifts the works under it, and vouches for the characters in them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
  try {
    const db = fixture(dir)
    const add = (id: string, text: string, medium: string | null) => {
      db.run('INSERT INTO entities (id, kind, medium, type) VALUES (?, ?, ?, NULL)', [id, 'work', medium])
      const { lastInsertRowid: name } = db.run(
        "INSERT INTO names (entity, ekind, text, lang, kind, source, flat, latin, variant, support) VALUES (?, 'work', ?, 'en', 'main', 'danbooru', ?, ?, 0, 1)",
        [id, text, flat(text), latinKey(text)],
      )
      for (const part of partsOf(text))
        db.run('INSERT INTO parts (name, entity, part) VALUES (?, ?, ?)', [name, id, part])
    }
    add('w/danbooru:harbor', 'Old Harbor', null)
    add('w/x:7', 'Harbor Arcade', 'game')
    add('w/x:8', 'Night at the Harbor', 'game')
    add('w/x:9', 'Lantern', 'manga')
    add('w/danbooru:lanternfest', 'Lanternfest', null)
    add('w/x:10', 'Night Watch', 'manga')
    db.run("INSERT INTO refs (entity, ref, rank, tier, own) VALUES ('w/danbooru:harbor', 'danbooru:harbor', 900, 0, 1)")
    db.run(
      "INSERT INTO ranks (entity, rank) VALUES ('w/danbooru:harbor', 0.8), ('w/x:7', 0.8), ('w/x:8', 0.7), ('w/danbooru:lanternfest', 0.95), ('w/x:9', 0.4)",
    )
    db.run(
      "INSERT INTO lineage (entity, tag, depth) VALUES ('w/x:7', 'harbor', 0), ('w/x:8', 'harbor', 0), ('w/x:3', 'harbor', 0), ('w/x:10', 'lanternfest', 0)",
    )
    const { eid, kin } = contextOf(new Map([['unlicensed', db]]))
    const at = (id: string) => eid.get(id) as number
    expect(kin.get(at('w/danbooru:harbor'))).toEqual([at('w/danbooru:harbor'), at('w/x:3'), at('w/x:7'), at('w/x:8')])
    expect(kin.get(at('w/x:7'))).toBeUndefined()
    db.close()
    const log = spyOn(console, 'log').mockImplementation(() => {})
    await chunk(dir)
    log.mockRestore()
    const names = new Names(fileSource(join(dir, 'site')))
    const found = await names.search('harbor', { kind: 'work' })
    expect(found.map((card) => card.id)).toEqual(['w/danbooru:harbor', 'w/x:7', 'w/x:8'])
    expect(found.map((card) => card.lineage)).toEqual([[], ['harbor'], ['harbor']])
    const lanterns = await names.search('lantern', { kind: 'work' })
    expect(lanterns.map((card) => card.id)).toEqual(['w/x:9', 'w/danbooru:lanternfest'])
    const [pip] = await names.search('pip harbor', { kind: 'character' })
    expect(pip?.id).toBe('c/x:2')
    const works = await names.tagged('harbor', { kind: 'work' })
    expect(works.map((card) => card.id)).toEqual(['w/danbooru:harbor', 'w/x:7', 'w/x:8', 'w/x:3'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const TITLES = [
  'Starfall',
  'Starfall Encore',
  'New Starfall',
  'Tidepool',
  '星降る夜',
  '後藤ひとり',
  'ひとり',
  'Pip',
  'Gotou Hitori',
  '고토 히토리',
]

interface Made {
  character: boolean
  names: string[]
  group: number
  rank: number | undefined
  synonym: boolean
}

const world: fc.Arbitrary<Made[]> = fc.array(
  fc.record({
    character: fc.boolean(),
    names: fc.uniqueArray(fc.constantFrom(...TITLES), { minLength: 1, maxLength: 3 }),
    group: fc.nat(2),
    rank: fc.constantFrom(undefined, 0.5, 0.9),
    synonym: fc.boolean(),
  }),
  { minLength: 1, maxLength: 9 },
)

function worldDb(dir: string, entities: Made[]): void {
  const db = new Database(join(dir, 'unlicensed.sqlite'), { create: true })
  schema(db)
  const insertName = db.prepare(
    "INSERT INTO names (entity, ekind, text, lang, kind, source, flat, latin, variant, support) VALUES (?, ?, ?, NULL, ?, 'bangumi', ?, ?, 0, 1)",
  )
  const keyed = (table: string, column: string) =>
    db.prepare(`INSERT INTO ${table} (name, entity, ${column}) VALUES (?, ?, ?)`)
  const [sound, part, initial] = [keyed('sounds', 'key'), keyed('parts', 'part'), keyed('initials', 'key')]
  const id = (at: number) => `${entities[at]?.character ? 'c' : 'w'}/x:${at}`
  const lastWork = new Map<number, string>()
  entities.forEach((entity, at) => {
    const kind = entity.character ? 'character' : 'work'
    db.run('INSERT INTO entities (id, kind, medium, type) VALUES (?, ?, ?, ?)', [id(at), kind, null, null])
    if (entity.rank !== undefined) db.run('INSERT INTO ranks (entity, rank) VALUES (?, ?)', [id(at), entity.rank])
    for (const text of entity.names) {
      const { lastInsertRowid: name } = insertName.run(
        id(at),
        kind,
        text,
        entity.synonym ? 'synonym' : 'main',
        flat(text),
        latinKey(text),
      )
      const base = qualifiers(text).base
      for (const key of soundKeys(base)) sound.run(name, id(at), key)
      for (const key of partsOf(text)) part.run(name, id(at), key)
      if ([...initials(base)].length >= 2) initial.run(name, id(at), initials(base))
    }
    const before = lastWork.get(entity.group)
    if (entity.character) {
      if (before) db.run('INSERT INTO works (character, work) VALUES (?, ?)', [id(at), before])
    } else {
      if (before) {
        db.run('INSERT INTO related (work, other) VALUES (?, ?)', [before, id(at)])
        db.run('INSERT INTO related (work, other) VALUES (?, ?)', [id(at), before])
      }
      lastWork.set(entity.group, id(at))
    }
  })
  db.run("INSERT INTO meta (key, value) VALUES ('built', '2026-01-01T00:00:00.000Z')")
  indexes(db)
  db.close()
}

test('over any small world, the files and SQLite rank the same results unless a typo is read', async () => {
  const quiet = spyOn(console, 'log').mockImplementation(() => {})
  try {
    await fc.assert(
      fc.asyncProperty(
        world,
        fc.uniqueArray(fc.constantFrom(...TITLES, 'star', 'tide', 'hitori', 'ㄱㅌ', 'gotou'), {
          minLength: 1,
          maxLength: 4,
        }),
        async (entities, queries) => {
          const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
          try {
            worldDb(dir, entities)
            await chunk(dir, 512)
            const index = new Index(dir, ['unlicensed'])
            try {
              for (const query of queries) {
                const names = new Names(fileSource(join(dir, 'site')))
                const files = await names.search(query)
                const sqlite = index.search(query)
                if (files.some((hit) => hit.match === 'typo') || sqlite.some((hit) => hit.how.includes('typo')))
                  continue
                expect([query, ...files.map((hit) => hit.id)]).toEqual([query, ...sqlite.map((hit) => hit.id)])
              }
            } finally {
              index.close()
            }
          } finally {
            rmSync(dir, { recursive: true, force: true })
          }
        },
      ),
      { numRuns: 30 },
    )
  } finally {
    quiet.mockRestore()
  }
})

test('an entity whose tags fold to one key keeps the least tier among them, whatever their posts', async () => {
  const quiet = spyOn(console, 'log').mockImplementation(() => {})
  const tag = fc.record({
    name: fc.constantFrom('soul_eater', 'soul-eater', 'soul_eater_(series)', 'SOUL_EATER'),
    tier: fc.nat(1),
    posts: fc.nat(500),
  })
  try {
    await fc.assert(
      fc.asyncProperty(fc.array(tag, { minLength: 1, maxLength: 4 }), async (tags) => {
        const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
        try {
          const db = new Database(join(dir, 'unlicensed.sqlite'), { create: true })
          schema(db)
          db.run("INSERT INTO entities (id, kind) VALUES ('w/x:1', 'work')")
          for (const { name, tier, posts } of tags)
            db.run("INSERT INTO refs (entity, ref, rank, tier, own) VALUES ('w/x:1', ?, ?, ?, 1)", [
              `danbooru:${name}`,
              posts,
              tier,
            ])
          db.run("INSERT INTO meta (key, value) VALUES ('built', '2026-01-01T00:00:00.000Z')")
          indexes(db)
          db.close()
          await chunk(dir, 512)
          const site = join(dir, 'site')
          const manifest = readManifest(readFileSync(join(site, 'manifest.json'), 'utf8'))
          const view = new View(manifest, ['unlicensed'], (path) => decode(path, readFileSync(join(site, path))))
          const rows = view.tagged('souleater', false)
          expect(rows.map((row) => row[7] ?? 0)).toEqual([Math.min(...tags.map((each) => each.tier))])
        } finally {
          rmSync(dir, { recursive: true, force: true })
        }
      }),
      { numRuns: 25 },
    )
  } finally {
    quiet.mockRestore()
  }
})

test('the files and SQLite give the same answers, and a family lifts its works whose names hold the query', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
  try {
    fixture(dir).close()
    await chunk(dir, 512)
    const index = new Index(dir, ['unlicensed'])
    for (const query of ['starfall', 'pip starfall', 'pip tidepool', 'tarfall', 'satrfall', '降る夜']) {
      const names = new Names(fileSource(join(dir, 'site')))
      const found = (await names.search(query)).map((card) => card.id)
      expect([query, ...index.search(query).map((hit) => hit.id)]).toEqual([query, ...found])
      expect(found.length).toBeGreaterThan(0)
    }
    const names = new Names(fileSource(join(dir, 'site')))
    expect((await names.search('pip starfall')).map((card) => card.id)).toEqual(['c/x:1'])
    expect((await names.search('pip tidepool')).map((card) => card.id)).toEqual(['c/x:2'])
    expect((await names.search('starfall', { kind: 'work' })).map((card) => card.id)).toEqual([
      'w/x:2',
      'w/x:6',
      'w/x:4',
      'w/x:1',
    ])
    index.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
