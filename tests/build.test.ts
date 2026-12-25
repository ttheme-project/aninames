import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { brokenRules, lostFrom } from '../src/audit.ts'
import { adultCharactersOf, adultTagsOf, genresFrom, namesOf, schema } from '../src/build.ts'
import {
  dominantOf,
  familyKeysOf,
  familyOf,
  groupsOf,
  type KeyedWork,
  kinOf,
  MOST_GROUP,
  namedNearby,
  startsWith,
  titleName,
} from '../src/families.ts'
import { crossoversOf, gatheringsOf, joinedParts } from '../src/graph.ts'
import { chosenOf, homeOf, learnedOf, settledTiers, tierOf } from '../src/homes.ts'
import { priorOf } from '../src/match.ts'
import type { Entry, Name, Nature, Ref } from '../src/model.ts'
import { gameGenres, labelsOf } from '../src/sources/bangumi.ts'
import { labelsIn, natureOf, placed, tagsSaid } from '../src/sources/wikidata.ts'
import { flat } from '../src/text.ts'
import { titledUnder } from '../src/titled.ts'

test('a copyright tag takes the same-title works the evidence ties together: the group its own name finds, else a group holding most of them, never a tie', () => {
  const ties = new Set(['tv|film', 'film|manga', 'game|tv'])
  const tied = (a: string, b: string) => ties.has(`${a}|${b}`) || ties.has(`${b}|${a}`)
  const series = groupsOf(['tv', 'film', 'manga', 'game', 'stray'], tied)
  expect(series).toEqual([['tv', 'film', 'manga', 'game'], ['stray']])
  expect(familyOf(series, new Set())).toEqual(['tv', 'film', 'manga', 'game'])
  expect(familyOf(series, new Set(['stray']))).toEqual(['stray'])
  expect(familyOf([['tv'], ['film', 'manga'], ['game']], new Set(['game', 'tv']))).toEqual(['tv', 'game'])
  expect(
    familyOf(
      [
        ['a', 'b'],
        ['c', 'd'],
      ],
      new Set(),
    ),
  ).toEqual([])
  expect(familyOf([['a'], ['b']], new Set())).toEqual([])
  expect(familyOf([['a', 'b'], ['c']], new Set())).toEqual(['a', 'b'])
  expect(familyOf([['vn', 'tv', 'manga'], ['comic'], ['comic_2']], new Set())).toEqual(['vn', 'tv', 'manga'])
  expect(familyOf([['vn', 'tv'], ['stray'], ['other']], new Set())).toEqual([])
  expect(familyOf([['game'], ['namesake']], new Set(), new Set(['game']))).toEqual(['game'])
  expect(familyOf([['a', 'b'], ['c'], ['d']], new Set(), new Set(['c', 'd']))).toEqual([])
  expect(familyOf([['solo']], new Set())).toEqual(['solo'])
  expect(familyOf([], new Set())).toEqual([])
})

test('a character goes home by the tag most of its works reach, then by its qualifier, then by its works or what characters sharing its qualifier chose', () => {
  expect(homeOf({ tag: 'crossover_quest', most: true }, 'tidepool_academy', undefined)).toBe('crossover_quest')
  expect(homeOf({ tag: 'crossover_quest', most: false }, 'tidepool_academy', undefined)).toBe('tidepool_academy')
  expect(homeOf({ tag: 'crossover_quest', most: false }, undefined, 'academy_saga')).toBe('crossover_quest')
  expect(homeOf(undefined, undefined, 'tidepool_academy')).toBe('tidepool_academy')
  expect(homeOf(undefined, undefined, undefined)).toBeUndefined()
  const votes = new Map([
    [
      'tpa',
      new Map([
        ['tidepool_academy', 4],
        ['crossover_quest', 1],
      ]),
    ],
    [
      'split',
      new Map([
        ['tidepool_academy', 2],
        ['crossover_quest', 2],
      ]),
    ],
    ['once', new Map([['tidepool_academy', 1]])],
  ])
  expect(learnedOf(votes)).toEqual(new Map([['tpa', 'tidepool_academy']]))
})

test("a character's works choose the most specific tag most of them reach and that is big enough, else the tag the most of them carry", () => {
  const posts = (tag: string) =>
    new Map([
      ['academy_saga', 90000],
      ['tidepool_academy', 400],
      ['tidepool_drama_cd', 120],
      ['crossover_quest', 50000],
    ]).get(tag) ?? 0
  const all = () => true
  const work = (weight: number, ...tags: [string, number][]) => ({ weight, tags: new Map(tags) })
  const games = [
    work(2, ['tidepool_academy', 0], ['academy_saga', 1]),
    work(2, ['tidepool_drama_cd', 0], ['academy_saga', 1]),
    work(2, ['academy_saga', 0]),
  ]
  expect(chosenOf(games, all, posts)).toEqual({ tag: 'academy_saga', most: true })
  const series = [
    work(2, ['tidepool_academy', 0], ['academy_saga', 1]),
    work(2, ['tidepool_academy', 0], ['academy_saga', 1]),
  ]
  expect(chosenOf(series, all, posts)).toEqual({ tag: 'tidepool_academy', most: true })
  expect(chosenOf(series, (tag) => tag !== 'tidepool_academy', posts)).toEqual({ tag: 'academy_saga', most: true })
  const lead = [work(3, ['tidepool_academy', 0]), work(2, ['crossover_quest', 0])]
  expect(chosenOf(lead, all, posts)).toEqual({ tag: 'tidepool_academy', most: true })
  const spread = [
    work(2, ['tidepool_academy', 0]),
    work(2, ['tidepool_academy', 0]),
    work(2, ['crossover_quest', 0]),
    work(2, ['tidepool_drama_cd', 0]),
  ]
  expect(chosenOf(spread, all, posts)).toEqual({ tag: 'tidepool_academy', most: false })
  const even = [work(2, ['tidepool_academy', 0]), work(2, ['crossover_quest', 0])]
  expect(chosenOf(even, all, posts)).toEqual({ tag: 'crossover_quest', most: false })
  expect(chosenOf(even, (tag) => tag !== 'crossover_quest', posts)).toEqual({ tag: 'tidepool_academy', most: false })
  expect(chosenOf([work(2)], all, posts)).toBeUndefined()
})

test('a lead of a work under a franchise leads the franchise, when a tenth as many collected it as its best known', () => {
  const size = (work: string) => ({ harbor_arcade: 30000, harbor_dance: 4000, harbor_leaflet: 900 })[work]
  const lead = (work: string, franchise?: boolean) => tierOf(new Map([[work, 0]]), size, 30000, franchise)
  expect(lead('harbor_dance')).toBe(1)
  expect(lead('harbor_dance', true)).toBe(0)
  expect(lead('harbor_leaflet', true)).toBe(1)
})

test("a character's place in its home's cast is its best role in a work of that home, a lead counting only in a work with a third of the home's most collected", () => {
  const home = new Map([
    ['harbor_tv', 30000],
    ['harbor_film', 12000],
    ['harbor_spinoff', 900],
  ])
  const size = (work: string) => home.get(work)
  expect(
    tierOf(
      new Map([
        ['harbor_tv', 1],
        ['harbor_film', 0],
      ]),
      size,
      30000,
    ),
  ).toBe(0)
  expect(
    tierOf(
      new Map([
        ['harbor_tv', 1],
        ['crossover_quest', 0],
      ]),
      size,
      30000,
    ),
  ).toBe(1)
  expect(
    tierOf(
      new Map([
        ['harbor_tv', 2],
        ['harbor_spinoff', 0],
      ]),
      size,
      30000,
    ),
  ).toBe(1)
  expect(tierOf(new Map([['harbor_tv', 2]]), size, 30000)).toBe(2)
  expect(tierOf(new Map(), size, 30000)).toBe(2)
})

test('a character is adult only when every work it is in, in any layer, is adult', () => {
  const character = (id: string, layers: Ref[][]) => ({
    id,
    kind: 'character' as const,
    members: layers.map((works): { entry: Entry } => ({ entry: { id: 'vndb:c1', names: [], works } })),
  })
  const found = adultCharactersOf(
    [
      character('c/parody', [['vndb:v1']]),
      character('c/guest', [['vndb:v1'], ['bangumi:7']]),
      character('c/unplaced', [[]]),
    ],
    (work) => `w/${work}`,
    new Set(['w/vndb:v1']),
  )
  expect([...found]).toEqual(['c/parody'])
})

test('a tag is adult only when every work under it is', () => {
  const works: [string, string[]][] = [
    ['w/1', ['velvet_nights', 'velvet']],
    ['w/2', ['velvet']],
    ['w/3', ['harbor']],
  ]
  expect([...adultTagsOf(works, new Set(['w/1']))]).toEqual(['velvet_nights'])
  expect([...adultTagsOf(works, new Set(['w/1', 'w/2']))]).toEqual(['velvet_nights', 'velvet'])
})

test('whatever members a character is split into, it is adult exactly when it has works and every one is adult', () => {
  const ref = fc.nat(6).map((n): Ref => `bangumi:${n}`)
  fc.assert(
    fc.property(
      fc.array(fc.array(ref, { maxLength: 4 }), { minLength: 1, maxLength: 3 }),
      fc.uniqueArray(ref, { maxLength: 7 }),
      fc.uniqueArray(ref, { maxLength: 7 }),
      (members, adult, unknown) => {
        const resolve = (work: string) => (unknown.includes(work as Ref) ? undefined : `w/${work}`)
        const verdict = (split: Ref[][]) =>
          adultCharactersOf(
            [
              {
                id: 'c/x',
                kind: 'character',
                members: split.map((works) => ({ entry: { id: 'vndb:c1', names: [], works } })),
              },
            ],
            resolve,
            new Set(adult.map((work) => `w/${work}`)),
          ).has('c/x')
        const works = members.flat().filter((work) => resolve(work) !== undefined)
        expect(verdict(members)).toBe(works.length > 0 && works.every((work) => adult.includes(work)))
        expect(verdict([members.flat()])).toBe(verdict(members))
      },
    ),
  )
})

test('a kana name gets the same generated spellings whatever language a source labels it with outside Chinese and Korean', () => {
  const kana = fc.string({
    unit: fc.constantFrom(...'あかさたなはまやらわんがぱきゃっーアカサタナハマヤラワンガパキャッ'),
    minLength: 1,
    maxLength: 6,
  })
  fc.assert(
    fc.property(kana, fc.constantFrom('en', 'fr', 'id', 'ja-Latn'), (text, lang) => {
      const generated = (label: string) =>
        namesOf(
          {
            id: 'c/bangumi:1',
            kind: 'character',
            layer: 'unlicensed',
            members: [
              {
                source: 'vndb',
                layer: 'core',
                entry: { id: 'vndb:c1', kind: 'character', names: [{ text, lang: label, kind: 'main' }] },
                popularity: 0,
              },
            ],
          },
          'core',
          new Map(),
        )
          .filter((row) => row.kind === 'generated')
          .map((row) => [row.text, row.lang])
      expect(generated(lang)).toEqual(generated('ja'))
    }),
  )
})

test("a form's own name is no official name of its character, unless another source or the plain tag says it", () => {
  const tag = (id: string, text: string, form = false) => ({
    source: 'danbooru',
    layer: 'unlicensed' as const,
    entry: { id: `danbooru:${id}` as const, kind: 'character' as const, names: [{ text, kind: 'main' as const }] },
    popularity: 0,
    ...(form ? { form } : {}),
  })
  const rows = namesOf(
    {
      id: 'c/bangumi:1',
      kind: 'character',
      layer: 'unlicensed',
      members: [
        tag('quill_harbor', 'quill harbor'),
        tag('quill_harbor_(maid)', 'quill harbor (maid)', true),
        tag('smol_quill', 'smol quill', true),
        tag('night_quill', 'night quill', true),
        {
          source: 'bangumi',
          layer: 'unlicensed',
          entry: { id: 'bangumi:1', kind: 'character', names: [{ text: 'Night Quill', kind: 'synonym' }] },
          popularity: 0,
        },
      ],
    },
    'unlicensed',
    new Map(),
  )
  const official = rows.filter((row) => row.kind === 'main').map((row) => row.text)
  expect(new Set(official)).toEqual(new Set(['quill harbor', 'quill harbor (maid)', 'night quill']))
})

test('a name that is a web address never reaches a file, and a title that only holds :// does', () => {
  const texts = namesOf(
    {
      id: 'w/bangumi:1',
      kind: 'work',
      layer: 'unlicensed',
      members: ['https://acg.gamer.com.tw/acgDetail.php?s=140236', '未踏召喚://ブラッドサイン', 'WWW.WORKING!!'].map(
        (text) => ({
          source: 'aod',
          layer: 'core',
          entry: { id: 'mal:1', kind: 'work', names: [{ text, kind: 'synonym' }] },
          popularity: 0,
        }),
      ),
    },
    'core',
    new Map(),
  ).map((row) => row.text)
  expect(texts).toEqual(['未踏召喚://ブラッドサイン', 'WWW.WORKING!!'])
})

test('a symbol that names another work keeps its title apart, and other punctuation does not', () => {
  expect(titleName('呪術廻戦≡')).not.toBe(titleName('呪術廻戦'))
  expect(titleName('∀ガンダム')).not.toBe(titleName('ガンダム'))
  expect(titleName('ぼっち・ざ・ろっく！')).toBe(titleName('ぼっち・ざ・ろっく!'))
})

test('a work with its own tag and an anime proper outrank a trailer', () => {
  expect(priorOf('anime', 'UNKNOWN', false)).toBe(0)
  expect(priorOf('game', 'GAME', true)).toBeGreaterThan(priorOf('anime', 'UNKNOWN', false))
  expect(priorOf('anime', 'TV', true)).toBeGreaterThan(priorOf('anime', 'TV', false))
})

test('an audit names each rule a build breaks: a name from another layer, a web address, an entity off the spine, a Bangumi id held twice, an adult with no works, a one-way tie, a tag above itself', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aninames-'))
  try {
    const open = (layer: string) => {
      const db = new Database(join(dir, `${layer}.sqlite`), { create: true })
      schema(db)
      return db
    }
    const [spine, core] = [open('unlicensed'), open('core')]
    spine.run(
      "INSERT INTO entities (id, kind) VALUES ('w/bangumi:1', 'work'), ('w/bangumi:2', 'work'), ('c/bangumi:3', 'character')",
    )
    spine.run("INSERT INTO works (character, work) VALUES ('c/bangumi:3', 'w/bangumi:1')")
    spine.run("INSERT INTO refs (entity, ref, tier, own) VALUES ('w/bangumi:2', 'danbooru:harbor_arcade', 0, 1)")
    spine.run("INSERT INTO lineage (entity, tag, depth) VALUES ('w/bangumi:2', 'harbor', 0)")
    expect(await brokenRules(dir)).toEqual([])
    const name = core.prepare(
      "INSERT INTO names (entity, ekind, text, kind, source, flat, latin, variant, support) VALUES (?, 'work', 'Star', 'main', ?, 'star', 'star', 0, 1)",
    )
    name.run('w/bangumi:1', 'bangumi')
    name.run('w/bangumi:9', 'wikidata')
    core.run(
      "INSERT INTO names (entity, ekind, text, kind, source, flat, latin, variant, support) VALUES ('w/bangumi:1', 'work', 'https://example.test/art.png', 'synonym', 'aod', 'x', 'x', 0, 1)",
    )
    spine.run("INSERT INTO refs (entity, ref, tier, own) VALUES ('w/bangumi:1', 'bangumi:2', 0, 1)")
    spine.run("INSERT INTO adults (entity) VALUES ('c/bangumi:3')")
    spine.run("INSERT INTO related (work, other) VALUES ('w/bangumi:1', 'w/bangumi:2')")
    spine.run("INSERT INTO lineage (entity, tag, depth) VALUES ('w/bangumi:2', 'harbor_arcade', 1)")
    expect(await brokenRules(dir)).toEqual([
      '1 names in core come from another layer',
      '1 names in core are web addresses',
      '1 entities core names are not unlicensed entities',
      '1 entities hold the id of another Bangumi entity of their kind',
      '1 characters are adult or not against their works',
      '1 ties between works run one way',
      '1 entities are under a tag of their own',
    ])
    spine.close()
    core.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an audit fails a table that lost a tenth of its rows, not one that lost less nor a source whose day is gone', () => {
  expect(lostFrom({ 'unlicensed.names': 100 }, { 'unlicensed.names': 91 })).toEqual([])
  expect(lostFrom({ 'unlicensed.names': 100 }, { 'unlicensed.names': 89 })).toHaveLength(1)
  expect(lostFrom({ 'kowiki.names': 100 }, {})).toHaveLength(1)
  expect(lostFrom({ 'danbooru.dated': '2026-10-03' }, {})).toEqual([])
})

function keyed(rows: [root: string, year: number, tag?: string, posts?: number][]): Map<string, KeyedWork> {
  return new Map(
    rows.map(([root, year, tag, posts]) => [root, { key: `bangumi-${root}`, year, rank: 0, tag, posts: posts ?? 0 }]),
  )
}

function linked(pairs: [string, string][]): Map<string, Set<string>> {
  const links = new Map<string, Set<string>>()
  for (const [a, b] of pairs) {
    links.set(a, (links.get(a) ?? new Set()).add(b))
    links.set(b, (links.get(b) ?? new Set()).add(a))
  }
  return links
}

test('a work with no tag takes the nearest tag within two hops, the one with the most posts', () => {
  const works = keyed([
    ['season1', 2020, 'moonlit_harbor', 500],
    ['season2', 2022],
    ['movie', 2024],
    ['spinoff', 2023, 'harbor_cats', 90],
    ['special', 2025],
    ['far', 2026],
  ])
  const links = linked([
    ['season1', 'season2'],
    ['season2', 'movie'],
    ['season2', 'spinoff'],
    ['movie', 'special'],
    ['special', 'far'],
  ])
  const keys = familyKeysOf(works, links)
  expect(keys.get('season1')).toBeUndefined()
  expect(keys.get('season2')).toEqual({ key: 'moonlit_harbor', tier: 2 })
  expect(keys.get('movie')).toEqual({ key: 'moonlit_harbor', tier: 2 })
  expect(keys.get('special')).toEqual({ key: 'bangumi-special', tier: 0 })
  expect(keys.get('far')).toEqual({ key: 'bangumi-special', tier: 1 })
})

test('a related work names the franchise above its own tag, its tag only to a title that holds its name, and none to one said to be in another', () => {
  const work = (key: string, more: Partial<KeyedWork> = {}): [string, KeyedWork] => [
    key,
    { key: `bangumi-${key}`, year: 2020, rank: 1, tag: undefined, posts: 0, ...more },
  ]
  const works = new Map([
    work('arcade', { tag: 'harbor_arcade', posts: 90 }),
    work('arcade special', { wide: 'harbor', hints: ['harbor_arcade'] }),
    work('arcade sequel'),
    work('crossover', { wide: 'tidewater' }),
    work('crossover comic'),
    work('arcade book', { under: 'harbor_book', wide: 'harbor' }),
  ])
  const links = linked([
    ['arcade', 'arcade special'],
    ['arcade', 'arcade sequel'],
    ['arcade', 'crossover'],
    ['crossover', 'crossover comic'],
    ['arcade', 'arcade book'],
  ])
  const above = new Map([
    ['harbor_arcade', new Set(['harbor'])],
    ['harbor_book', new Set(['harbor'])],
  ])
  const keys = familyKeysOf(works, links, above)
  expect(keys.get('arcade special')?.key).toBe('harbor_arcade')
  expect(keys.get('arcade sequel')?.key).toBe('harbor')
  expect(keys.get('crossover')?.key).toBe('tidewater')
  expect(keys.get('crossover comic')?.key).toBe('tidewater')
  expect(keys.get('arcade book')?.key).toBe('harbor_book')
})

test('a work two steps away lends its tag to a title that holds a name of it, not one a broader tag has too, nor one a number follows', () => {
  const work = (key: string, tag?: string): [string, KeyedWork] => [
    key,
    { key: `bangumi-${key}`, year: 2020, rank: 1, tag, posts: 0 },
  ]
  const works = new Map([
    work('dance', 'harbor_dance'),
    work('run', 'harbor_run_1'),
    work('film'),
    work('special'),
    work('far'),
  ])
  const links = linked([
    ['dance', 'film'],
    ['run', 'film'],
    ['film', 'special'],
    ['special', 'far'],
  ])
  const names = new Map([
    ['harbor', new Set(['harbor'])],
    ['harbor_dance', new Set(['harbor', 'harbordance'])],
    ['harbor_run', new Set(['harborrun'])],
    ['harbor_run_1', new Set(['harborrun1'])],
  ])
  const above = new Map([
    ['harbor_dance', new Set(['harbor'])],
    ['harbor_run_1', new Set(['harbor_run'])],
    ['harbor_run', new Set(['harbor'])],
  ])
  const near = namedNearby(works, links, names, above)
  expect(near('special', 'Harbor Dance Encore')).toEqual(['harbor_dance', 'harbor'])
  expect(near('special', 'Harbor Dance 2')).toEqual(['harbor'])
  expect(near('special', 'Harbor Dance II')).toEqual(['harbor'])
  expect(near('film', 'Harbor Run 10')).toEqual(['harbor_run', 'harbor'])
  expect(near('far', 'Harbor Dance Encore')).toEqual([])
})

test('a work that ties three or more unrelated titles passes nothing between them, unless it has a tag or a title like theirs', () => {
  const names = new Map(
    ['灯台守', '港の猫', '潮騒食堂', '星歌', '合同特番 夏', '合同特番 冬'].map((title, at) => [
      `w${at}`,
      new Set([title]),
    ]),
  )
  const links = linked([
    ['w0', 'w4'],
    ['w1', 'w4'],
    ['w2', 'w4'],
    ['w4', 'w5'],
    ['w3', 'w0'],
  ])
  const kin = (...known: string[]) =>
    kinOf({ links, spoken: names, gathered: gatheringsOf(links, names), crossed: new Set() }, new Set(known))
  expect(kin().get('w0')).toEqual(new Set(['w3']))
  expect(kin().get('w4')).toEqual(new Set(['w5']))
  expect(kin('w4').get('w0')).toEqual(new Set(['w4', 'w3']))
  const works = keyed([
    ['w0', 2018],
    ['w1', 2019, 'harbor_cats', 900],
    ['w2', 2020],
    ['w3', 2017],
    ['w4', 2021],
    ['w5', 2022],
  ])
  const keys = familyKeysOf(works, kin('w1'))
  expect(keys.get('w2')?.key).toBe('bangumi-w2')
  expect(keys.get('w0')?.key).toBe('bangumi-w3')
  expect(keys.get('w5')?.key).toBe('bangumi-w4')
})

test('a known lead of one tag in a line leads the others too, except where that would leave a tag without leads with one or two', () => {
  const quiet = [0, 1, 1, 2].map((line) => ({ tag: 'harbor_2', own: 2, line, posts: 100 }))
  const busy = Array.from({ length: 6 }, () => ({ tag: 'harbor_3', own: 1, line: 0, posts: 100 }))
  const led = [
    { tag: 'harbor', own: 0, line: 0, posts: 1000 },
    { tag: 'harbor', own: 2, line: 0, posts: 20 },
    { tag: 'harbor', own: 2, line: 0, posts: 19 },
  ]
  const tier = settledTiers([...quiet, ...busy, ...led])
  expect(quiet.map(tier)).toEqual([2, 2, 2, 2])
  expect(busy.map(tier)).toEqual([0, 0, 0, 0, 0, 0])
  expect(led.map(tier)).toEqual([0, 0, 2])
})

test('who is drawn a thousand times in a series leads it with no role in a work of it, unless that would leave fewer than six', () => {
  const singers = [0, 900, 1000, 6000].map((here) => ({ tag: 'harbor_voices', own: 2, line: 2, posts: here, here }))
  const star = { tag: 'harbor_voices', own: 0, line: 0, posts: 90000, here: 90000 }
  expect([star, ...singers].map(settledTiers([star, ...singers]))).toEqual([0, 2, 2, 0, 0])
  expect(singers.map(settledTiers(singers))).toEqual([2, 2, 2, 2])
  const guest = { tag: 'quay', own: 0, line: 0, posts: 90000, guest: true }
  expect(settledTiers([guest])(guest)).toBe(1)
})

test('who takes up a leading part of a series with no lead by its story leads it, but no guest does', () => {
  const mascots = [0.55, 0.15, 0.14].map((share) => ({ tag: 'harbor_drums', own: 2, line: 2, posts: 90, share }))
  expect(mascots.map(settledTiers(mascots))).toEqual([0, 0, 2])
  const told = { tag: 'harbor_drums', own: 0, line: 0, posts: 90, share: 0.05 }
  expect([told, ...mascots].map(settledTiers([told, ...mascots]))).toEqual([0, 2, 2, 2])
  const guest = { tag: 'quay', own: 2, line: 2, posts: 90, share: 0.9, guest: true }
  expect(settledTiers([guest])(guest)).toBe(2)
})

test('a crossover of two series passes neither to the other, and one inside a series passes', () => {
  const names = linked([])
  for (const [work, title] of [
    ['harbor', '港の灯台'],
    ['stars', '星の食堂'],
    ['both', '港の灯台×星の食堂'],
    ['film', '港の灯台 劇場版'],
    ['twice', '港の灯台×港の灯台 劇場版'],
  ] as const)
    names.set(work, new Set([title]))
  const links = linked([
    ['both', 'harbor'],
    ['both', 'stars'],
    ['twice', 'harbor'],
    ['twice', 'film'],
  ])
  const joined = new Map(['both', 'twice'].map((at) => [at, [...(names.get(at) ?? [])].map(joinedParts)]))
  const crossed = crossoversOf(links, names, joined)
  expect(crossed).toEqual(new Set(['both']))
  const kin = kinOf({ links, spoken: names, gathered: new Set(), crossed }, new Set())
  expect(kin.get('stars')).toEqual(new Set())
  expect(kin.get('film')).toEqual(new Set(['twice']))
})

test('works no tag reaches form a family under the earliest of them, and a group too large to be one stays apart', () => {
  const small = familyKeysOf(
    keyed([
      ['manga', 2016],
      ['tv', 2019],
      ['film', 2021],
      ['alone', 2020],
    ]),
    linked([
      ['manga', 'tv'],
      ['tv', 'film'],
    ]),
  )
  expect(small.get('manga')).toEqual({ key: 'bangumi-manga', tier: 0 })
  expect(small.get('tv')).toEqual({ key: 'bangumi-manga', tier: 1 })
  expect(small.get('film')).toEqual({ key: 'bangumi-manga', tier: 1 })
  expect(small.get('alone')).toEqual({ key: 'bangumi-alone', tier: 0 })
  const roots = Array.from({ length: MOST_GROUP + 1 }, (_, at) => `w${at}`)
  const large = familyKeysOf(
    keyed(roots.map((root, at) => [root, 2000 + at])),
    linked(roots.slice(1).map((root, at) => [roots[at] as string, root])),
  )
  expect(large.get('w5')).toEqual({ key: 'bangumi-w5', tier: 0 })
})

test('a family of one year is headed by its most collected work', () => {
  const works = new Map<string, KeyedWork>([
    ['book', { key: 'bangumi-book', year: 2023, rank: 90, tag: undefined, posts: 0 }],
    ['film', { key: 'bangumi-film', year: 2023, rank: 9000, tag: undefined, posts: 0 }],
  ])
  expect(familyKeysOf(works, linked([['book', 'film']])).get('book')).toEqual({ key: 'bangumi-film', tier: 1 })
})

test('a Latin label for every language is the English one of an item that has no other', () => {
  const label = (text: string, lang?: string): Name => ({ text, kind: 'official', ...(lang ? { lang } : {}) })
  expect(labelsIn({ labels: [label('Moonlit Harbor: 2nd Tide')] })).toEqual([label('Moonlit Harbor: 2nd Tide', 'en')])
  const translated = [label('Moonlit Harbor'), label('Harbour by Moonlight', 'en')]
  expect(labelsIn({ labels: translated })).toEqual(translated)
  expect(labelsIn({ labels: [label('月光の港'), label('Лунная гавань')] })).toEqual([
    label('月光の港'),
    label('Лунная гавань'),
  ])
})

test('a work keeps the labels three users or more gave it, half as many as gave its commonest', () => {
  const labels = (...counts: number[]) => labelsOf(counts.map((count, at) => ({ name: `label ${at}`, count })))
  expect(labels(12, 6, 5)).toEqual(['label 0', 'label 1'])
  expect(labels(3, 2)).toEqual(['label 0'])
  expect(labels(2)).toEqual([])
  expect(labels()).toEqual([])
})

test('a game says rhythm or adventure from its genre and tags, and other only when a genre says neither', () => {
  expect(gameGenres(['MUG'], ['游戏', '街机'])).toEqual(['rhythm'])
  expect(gameGenres([], ['iOS', 'MUG'])).toEqual(['rhythm'])
  expect(gameGenres(['MUG & ADV'], [])).toEqual(['rhythm', 'adventure'])
  expect(gameGenres(['恋愛アドベンチャー'], [])).toEqual(['adventure'])
  expect(gameGenres([], ['Galgame', 'PC'])).toEqual(['adventure'])
  expect(gameGenres(['RPG'], ['PC'])).toEqual(['other'])
  expect(gameGenres([''], ['PC'])).toEqual([])
  expect(gameGenres(['SMUGGLER'], [])).toEqual(['other'])
})

test('a visual novel is a game VNDB lists unless its genre says otherwise', () => {
  expect(genresFrom([], true)).toEqual(['vn'])
  expect(genresFrom(['adventure'], true)).toEqual(['vn'])
  expect(genresFrom(['other'], true)).toEqual([])
  expect(genresFrom(['adventure'], false)).toEqual([])
  expect(genresFrom(['rhythm'], true)).toEqual(['rhythm'])
  expect(genresFrom(['rhythm', 'adventure'], true)).toEqual(['rhythm', 'vn'])
})

test('a tag has a nature only when every type its item states names one', () => {
  expect(natureOf(['Q11446438'])).toBe('group')
  expect(natureOf(['Q11338907', 'Q1897589'])).toBe('software')
  expect(natureOf(['Q126480223', 'Q20739124'])).toBe('group')
  expect(natureOf(['Q891723', 'Q167270'])).toBe('organization')
  expect(natureOf(['Q8102'])).toBe('term')
  expect(natureOf(['Q196600', 'Q850978'])).toBeUndefined()
  expect(natureOf(['Q431289'])).toBeUndefined()
  expect(natureOf([])).toBeUndefined()
})

test('of two items with one tag the franchise takes the tag, and the work keeps its catalog ids', () => {
  const items = new Map<string, { refs: Ref[]; parts: Ref[] }>([
    ['Q1', { refs: ['danbooru:harbor', 'mal:1'], parts: [] }],
    ['Q2', { refs: ['danbooru:harbor', 'igdb:2'], parts: ['mal:1'] }],
    ['Q3', { refs: ['danbooru:lantern', 'mal:3'], parts: [] }],
  ])
  const natures = new Map<string, Nature>([['Q2', 'franchise']])
  const said = tagsSaid(items, natures)
  expect([...said]).toEqual([['danbooru:harbor', 'franchise']])
  const at = (q: string) => placed(items.get(q) ?? { refs: [], parts: [] }, natures.get(q), said)
  expect(at('Q1')).toEqual({ refs: ['mal:1'], parts: [] })
  expect(at('Q2')).toEqual({ refs: ['danbooru:harbor'], parts: ['mal:1', 'igdb:2'] })
  expect(at('Q3')).toEqual({ refs: ['danbooru:lantern', 'mal:3'], parts: [] })
})

test('a tag finds a title by its leading words, never by part of a word', () => {
  expect(startsWith(['tide', 'runner', 'ii'], ['tide', 'runner'])).toBe(true)
  expect(startsWith(['tide', 'runner'], ['tide', 'runner'])).toBe(true)
  expect(startsWith(['tiderunner'], ['tide', 'runner'])).toBe(false)
  expect(startsWith(['tide'], ['tide', 'runner'])).toBe(false)
})

test('a title goes under the tag whose name of two words it starts with or whose long Japanese name it holds whole, the longest such name, the broadest of the tags that share it, and none a qualifier tells apart, that stops at “of” or that runs over a colon into the middle of a phrase, else words inside it; a katakana name no work of the tag is titled with counts only as the whole title or when long and set apart, and one six other tags of the franchise begin with is the franchise’s', () => {
  const copyright = (tag: string, ...link: string[]) => ({
    source: 'danbooru',
    layer: 'unlicensed' as const,
    popularity: 0,
    entry: { id: `danbooru:${tag}` as Ref, family: true, names: [], link },
  })
  const sequels = ['seed', 'uc', 'age', 'ez', 'zz', 'nt']
  const titled = titledUnder(
    [
      copyright('sound_harbor', 'sound harbor', 'サウンドハーバーー'),
      copyright('super_harbor_wars', '超港湾機械大戦', '超港湾機械大戦α外伝'),
      copyright('sound_harbor_wars', 'Sound Harbor: Gravity Wars'),
      copyright('moon', 'moon'),
      copyright('twin_tide', 'Twin Tide'),
      copyright('twin_tide_ii', 'Twin Tide'),
      copyright('lantern_song_(series)', 'Lantern Song'),
      copyright('lantern_song_(harbor)', 'Lantern Song', 'ランタンソングス'),
      copyright('songs_of_(series)', 'Songs of'),
      {
        ...copyright('harbor_heroes', 'スーパーハーバー'),
        entry: {
          ...copyright('harbor_heroes', 'スーパーハーバー').entry,
          names: [{ text: 'スーパーハーバー(港)', kind: 'synonym' as const }],
        },
      },
      copyright('tide_dance', 'Tide Dance'),
      copyright('tide_dance_(series)', 'Tide Dance'),
      copyright('night_circus', 'ミッドナイトサーカス'),
      copyright('light_circus', 'ムーンライトサーカス'),
      copyright('fairy_circus', 'フェアリーサーカス'),
      copyright('harbor_guard_00', '港湾機動警備隊員00'),
      copyright('harbor_guard', '港湾機動警備隊員'),
      copyright('tide_soldier_1979', '潮騒戦士トライデント'),
      ...sequels.map((name) => copyright(`tide_soldier_${name}`, `潮騒戦士トライデント${name}`)),
    ],
    new Map([
      ['tide_dance', new Set(['tide_dance_(series)'])],
      ...['1979', ...sequels].map((name) => [`tide_soldier_${name}`, new Set(['tide_soldier'])] as const),
    ]),
    new Map([['night_circus', new Set([flat('ミッドナイトサーカス2')])]]),
  )
  const under = (title: string) => titled(title)?.tag
  expect(under('SOUND HARBOR IV HEAVENLY HAVEN')).toBe('sound_harbor')
  expect(under('Sound Harbor III -Gravity Wars-')).toBe('sound_harbor')
  expect(under('Sound Harbor Gravity Wars Encore')).toBe('sound_harbor_wars')
  expect(under('Sound Harbors')).toBeUndefined()
  expect(under('Sound: Harbor Nights')).toBeUndefined()
  expect(under('Sound: Harbor')).toBe('sound_harbor')
  expect(under('Sound Harbor: Gravity Wars Encore')).toBe('sound_harbor_wars')
  expect(under('[Sound Harbor] 3rd Anniversary')).toBe('sound_harbor')
  expect(under('第2次超港湾機械大戦α外伝')).toBe('super_harbor_wars')
  expect(under('第2次超港湾機械大戦')).toBeUndefined()
  expect(under('Moon Phase')).toBeUndefined()
  expect(under('Twin Tide Encore')).toBeUndefined()
  expect(under('Lantern Song Encore')).toBe('lantern_song_(series)')
  expect(under('ランタンソングス第2集')).toBeUndefined()
  expect(under('Songs of the Tooth Fairies')).toBeUndefined()
  expect(under('スーパーハーバー')).toBeUndefined()
  expect(titled('Tide Dance F')).toEqual({ tag: 'tide_dance_(series)', by: 'shared name' })
  expect(titled('海のSound Harbor IV')).toEqual({ tag: 'sound_harbor', by: 'words inside' })
  expect(titled('海のSound Harbors')).toBeUndefined()
  expect(titled('Sound Harbor IV 超港湾機械大戦α外伝')).toEqual({ tag: 'sound_harbor', by: 'own name' })
  expect(under('帰ってきたミッドナイトサーカス')).toBe('night_circus')
  expect(under('ミッドナイトサーカスーツ')).toBeUndefined()
  expect(under('帰ってきたムーンライトサーカス')).toBe('light_circus')
  expect(under('ムーンライトサーカスパレード')).toBeUndefined()
  expect(under('フェアリーサーカス')).toBe('fairy_circus')
  expect(under('雲の上のフェアリーサーカス')).toBeUndefined()
  expect(under('港湾機動警備隊員0079')).toBe('harbor_guard')
  expect(under('港湾機動警備隊員00 79')).toBe('harbor_guard_00')
  expect(titled('潮騒戦士トライデント 銀灰の幻影')).toEqual({ tag: 'tide_soldier', by: 'shared name' })
  expect(titled('潮騒戦士トライデント')).toEqual({ tag: 'tide_soldier_1979', by: 'own name' })
  expect(titled('潮騒戦士トライデントSEED HD')).toEqual({ tag: 'tide_soldier_seed', by: 'own name' })
})

test('among the works a tag finds by title, one with a tenth of the most collected or fewer does not count', () => {
  expect(
    dominantOf(
      new Map([
        ['film', 2000],
        ['namesake', 40],
        ['sequel', 200],
      ]),
    ),
  ).toEqual(['film', 'sequel'])
  expect(dominantOf(new Map([['alone', 0]]))).toEqual(['alone'])
})
