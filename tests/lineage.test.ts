import { expect, test } from 'bun:test'
import fc from 'fast-check'
import type { Staged } from '../src/build.ts'
import type { Copyrights } from '../src/copyrights.ts'
import {
  castLines,
  labelledUnder,
  linesOf,
  narrowest,
  outward,
  placeIn,
  standing,
  turned,
  votedBy,
} from '../src/lineage.ts'
import type { Entry, Ref } from '../src/model.ts'
import { seatSeries } from '../src/series.ts'
import { link } from '../src/spine.ts'
import { node } from '../src/union.ts'

const ties = (pairs: [string, string][]) => {
  const out = new Map<string, Set<string>>()
  for (const [tag, up] of pairs) out.set(tag, (out.get(tag) ?? new Set<string>()).add(up))
  return out
}

const staged = (source: string, entry: Entry): Staged => ({ source, layer: 'unlicensed', entry, popularity: 0 })

const copyright = (tag: string, rank: number, within: string[] = [], ...names: string[]): Staged =>
  staged('danbooru', {
    id: `danbooru:${tag}`,
    kind: 'work',
    attach: true,
    family: true,
    names: [tag.replace(/_/g, ' '), ...names].map((text) => ({ text, kind: 'main' })),
    link: [tag.replace(/_/g, ' '), ...names],
    rank,
    ...(within.length > 0 ? { within: within.map((up): Ref => `danbooru:${up}`) } : {}),
  })

const game = (id: Ref, text: string, year: number, rank: number, related: Ref[] = []): Staged =>
  staged('bangumi', {
    id,
    kind: 'work',
    names: [{ text, lang: 'ja', kind: 'official' }],
    type: 'GAME',
    year,
    rank,
    related,
  })

const counts = (within: [string, number, [string, number][]][] = []): Copyrights => ({
  characters: new Map(),
  sizes: new Map(),
  within: new Map(within.map(([tag, posts, works]) => [tag, { posts, works }])),
})

test('what names a work places it, what names its franchise only narrows that or waits for a related work, and a hint only narrows', () => {
  const above = ties([
    ['tidewater_dance_2', 'tidewater_dance'],
    ['tidewater_dance', 'tidewater'],
    ['harbor_dance', 'harbor'],
  ])
  const place = (exact: string[], wide: string[] = [], hints: string[] = []) => placeIn({ exact, wide, hints }, above)
  expect(place(['tidewater', 'tidewater_dance'])).toEqual({ under: 'tidewater_dance', wide: undefined })
  expect(place(['tidewater', 'harbor'])).toEqual({ under: 'tidewater', wide: undefined })
  expect(place(['tidewater'], ['harbor'])).toEqual({ under: 'tidewater', wide: 'harbor' })
  expect(place(['tidewater'], ['tidewater_dance'])).toEqual({ under: 'tidewater_dance', wide: 'tidewater_dance' })
  expect(place(['tidewater'], [], ['harbor_dance', 'tidewater_dance_2']).under).toBe('tidewater_dance_2')
  expect(place([], ['harbor'], ['harbor_dance'])).toEqual({ under: undefined, wide: 'harbor_dance' })
  expect(place([], [], ['harbor_dance'])).toEqual({ under: undefined, wide: undefined })
})

test('a cast from a broader tag puts the whole tag under it, when nearly all posts of the tag carry that one too', () => {
  const cast = [
    { home: 'harbor', lead: true },
    { home: 'harbor', lead: false },
  ]
  const played = ['harbor_dance', 'lighthouse_dance', 'tidewater'].map((tag) => ({ tags: [tag], cast }))
  const above = castLines(
    played,
    ties([['harbor', 'tidewater']]),
    counts([
      ['harbor_dance', 100, [['harbor', 93]]],
      ['tidewater', 100, [['harbor', 95]]],
    ]),
  )
  expect(outward(above, 'harbor_dance')).toEqual(['harbor', 'tidewater'])
  expect(outward(above, 'lighthouse_dance')).toEqual([])
  expect(outward(above, 'tidewater')).toEqual([])
})

test('what its users call a work places it once nearly all works they call so are under one tag of that name', () => {
  const works = (count: number, labels: string[], ...under: string[]) =>
    Array.from({ length: count }, () => ({ labels, under: new Set(under) }))
  const labelled = labelledUnder(
    [
      ...works(16, ['潮騒', '港の作者'], 'tidewater'),
      ...works(16, ['潮騒アーケード'], 'tidewater_arcade', 'tidewater'),
      ...works(16, ['港'], 'harbor'),
      ...works(15, ['灯台'], 'lighthouse'),
      ...works(40, ['日常'], 'everyday'),
      ...works(20, ['日常'], 'harbor'),
      ...works(90, ['潮騒']),
    ],
    ties([
      ['潮騒', 'tidewater'],
      ['潮騒アーケード', 'tidewater_arcade'],
      ['港', 'harbor'],
      ['灯台', 'lighthouse'],
      ['日常', 'everyday'],
    ]),
    ties([['tidewater_arcade', 'tidewater']]),
  )
  expect(labelled(['潮騒', '日常'])).toBe('tidewater')
  expect(labelled(['潮騒', '潮騒アーケード'])).toBe('tidewater_arcade')
  expect(labelled(['潮騒', '港'])).toBeUndefined()
  for (const label of ['灯台', '日常', '港の作者', '海']) expect(labelled([label])).toBeUndefined()
})

test('the tags above a tag come nearest first, whatever loops the ties hold', () => {
  const above = ties([
    ['harbor_arcade_2', 'harbor_arcade'],
    ['harbor_arcade', 'harbor'],
    ['harbor', 'tidewater'],
    ['tidewater', 'harbor'],
  ])
  expect(outward(above, 'harbor_arcade_2')).toEqual(['harbor_arcade', 'harbor', 'tidewater'])
  expect(outward(above, 'harbor')).toEqual(['tidewater'])
  expect(outward(turned(above), 'harbor')).toEqual(['harbor_arcade', 'tidewater', 'harbor_arcade_2'])
  expect(narrowest(['harbor', 'harbor_arcade_2', 'harbor_arcade'], above)).toBe('harbor_arcade_2')
})

test('a tag goes under those danbooru implies, and under one that nearly all its posts carry when nothing implies it', () => {
  const above = linesOf(
    [
      copyright('harbor', 9000),
      copyright('harbor_arcade', 900, ['harbor']),
      copyright('harbor_arcade_2', 300, ['harbor_arcade', 'unlisted']),
      copyright('songbox', 5000),
      copyright('songbox_diva', 3400),
      copyright('visitor', 400),
    ],
    counts([
      ['songbox_diva', 3400, [['songbox', 3390]]],
      ['harbor_arcade_2', 300, [['harbor', 300]]],
      ['visitor', 400, [['songbox', 380]]],
    ]),
  )
  expect(above).toEqual(
    new Map([
      ['harbor_arcade', new Set(['harbor'])],
      ['harbor_arcade_2', new Set(['harbor_arcade'])],
      ['songbox_diva', new Set(['songbox'])],
    ]),
  )
})

test('a tag goes under the copyright its qualifier names, when four in five of its posts carry that one, or it is new and most others so named do', () => {
  const songs = ['lantern', 'anchor', 'seagull'].map((name) => `${name}_(songbox)`)
  const above = linesOf(
    [
      copyright('songbox', 5000),
      copyright('streamer', 4000),
      copyright('prototype_(game)', 900),
      ...songs.map((tag, at) => copyright(tag, 300 - at)),
      copyright('new_song_(songbox)', 100),
      copyright('tidewater_(streamer)', 200),
      copyright('harbor_(prototype)', 100),
    ],
    counts([
      ...songs.map((tag): [string, number, [string, number][]] => [tag, 200, [['songbox', 185]]]),
      ['tidewater_(streamer)', 200, [['streamer', 20]]],
    ]),
  )
  expect(above).toEqual(new Map([...songs, 'new_song_(songbox)'].map((tag) => [tag, new Set(['songbox'])])))
})

test('a tag its franchise qualifies joins the work of its name that says it is of that franchise, no other', () => {
  const song = (labels: string[]) => {
    const work = game('bangumi:1', '灯台', 2014, 300)
    return link(
      [
        { ...work, entry: { ...work.entry, labels } },
        copyright('songbox', 5000, [], '歌箱'),
        copyright('lighthouse_(songbox)', 300, [], '灯台'),
        copyright('lighthouse_(manga)', 200, [], '灯台'),
      ],
      false,
      counts(),
    ).graph.families
  }
  expect(song(['歌箱', '漫画']).get('danbooru:lighthouse_(songbox)')?.works).toEqual(['work|bangumi:1'])
  expect(song(['漫画']).get('danbooru:lighthouse_(songbox)')?.works).toEqual([])
  expect(song(['漫画']).get('danbooru:lighthouse_(manga)')?.works).toEqual(['work|bangumi:1'])
})

test('a series is the tag with its name or the one three quarters of its works are under, which takes the rest, else a franchise above the tags mostly made of its works', () => {
  const tags: Record<string, string[]> = {
    dance: ['harbor_dance', 'harbor'],
    run: ['harbor_run', 'harbor'],
    quest: ['harbor_quest', 'harbor'],
    trigger: ['tide_trigger'],
    cross: ['tide_cross'],
    crossover: ['lantern_wars'],
  }
  const above = ties([
    ['harbor_dance', 'harbor'],
    ['harbor_run', 'harbor'],
    ['harbor_quest', 'harbor'],
  ])
  const seats = seatSeries(
    [
      { key: 'series-harbor', works: ['dance', 'run', 'quest', 'harbor book'], called: [], taken: false },
      { key: 'series-tide', works: ['trigger', 'cross', 'crossover', 'tide book'], called: [], taken: false },
      { key: 'series-lantern', works: ['crossover', 'lantern 1', 'lantern 2'], called: [], taken: true },
      { key: 'series-named', works: ['dance', 'dance book', 'dance film'], called: ['moon', 'harbor'], taken: false },
      { key: 'series-single', works: ['lonely'], called: [], taken: false },
    ],
    (work) => tags[work] ?? [],
    (tag) => (tag === 'lantern_wars' ? 9 : 1),
    above,
  )
  for (const work of ['harbor book', 'dance book', 'dance film']) expect(seats.under.get(work)).toEqual(['harbor'])
  expect(seats.alone).toEqual(['series-tide'])
  for (const work of ['trigger', 'crossover', 'tide book']) expect(seats.under.get(work)).toEqual(['series-tide'])
  expect(seats.tied).toEqual([
    ['tide_trigger', 'series-tide'],
    ['tide_cross', 'series-tide'],
  ])
})

test('no ties, in any order, put a tag above itself', () => {
  const tag = fc.constantFrom('a', 'b', 'c', 'd', 'e')
  fc.assert(
    fc.property(fc.array(fc.tuple(tag, tag), { maxLength: 12 }), (pairs) => {
      const tags = ['a', 'b', 'c', 'd', 'e'].map((each, at) =>
        copyright(
          each,
          100 - at,
          pairs.filter(([from]) => from === each).map(([, up]) => up),
        ),
      )
      const above = linesOf(tags, counts())
      for (const each of above.keys()) {
        expect([...(above.get(each) ?? [])].some((up) => up === each || outward(above, up).includes(each))).toBe(false)
      }
    }),
  )
})

test('a tag is a work of its name only when that work is the first or the best known of all under it, and no narrower tag has it', () => {
  const year = (work: string) => ({ origin: 1999, sequel: 2004, remake: 2020, spinoff: 2010 })[work] ?? 0
  const known = (work: string) => ({ origin: 50, sequel: 900, remake: 300, spinoff: 10 })[work] ?? 0
  const claim = (works: string[], below: string[], lent: string[] = []) =>
    standing({ works, below, lent: new Set(lent) }, year, known)
  expect(claim(['origin'], ['sequel', 'remake'])).toEqual(['origin'])
  expect(claim(['sequel'], ['origin', 'remake'])).toEqual(['sequel'])
  expect(claim(['spinoff'], ['origin', 'sequel'])).toEqual([])
  expect(claim(['origin', 'spinoff'], ['origin', 'sequel'], ['origin'])).toEqual([])
  expect(claim(['spinoff'], [])).toEqual(['spinoff'])
  expect(claim(['origin'], ['origin'], ['origin'])).toEqual(['origin'])
  expect(claim([], ['origin', 'sequel'])).toEqual([])
})

test('a tag that calls itself a series is none of its works, however first', () => {
  const { graph } = link(
    [
      game('bangumi:1', '港町', 1999, 300, ['bangumi:9']),
      game('bangumi:9', '港町アーケード', 2008, 500),
      copyright('harbor_(series)', 9000, [], '港町'),
      copyright('harbor_arcade', 900, ['harbor_(series)'], '港町アーケード'),
    ],
    false,
    counts(),
  )
  expect(graph.families.get('danbooru:harbor_(series)')).toMatchObject({ works: [], loose: ['work|bangumi:1'] })
})

test('a work with the name of a series began it when it came before the works under it, and is a stranger when it came later', () => {
  const loose = (year: number) =>
    link(
      [
        game('bangumi:1', '港町', year, 300),
        game('bangumi:9', '港町アーケード', 2008, 500),
        copyright('harbor_(series)', 9000, [], '港町'),
        copyright('harbor_arcade', 900, ['harbor_(series)'], '港町アーケード'),
      ],
      false,
      counts(),
    ).graph.families.get('danbooru:harbor_(series)')?.loose
  expect(loose(1999)).toEqual(['work|bangumi:1'])
  expect(loose(2015)).toEqual([])
})

test('a cast puts its work under the narrowest tag two thirds of those with a home come from', () => {
  const above = ties([
    ['harbor_arcade', 'harbor'],
    ['harbor_film', 'harbor'],
  ])
  const vote = (...homes: (string | undefined)[]) =>
    votedBy(
      homes.map((home) => ({ home, lead: false })),
      above,
    )
  expect(vote('harbor_arcade', 'harbor_arcade', 'harbor')).toBe('harbor_arcade')
  expect(vote('harbor_arcade', 'harbor_film', 'harbor')).toBe('harbor')
  expect(vote('harbor_arcade', 'harbor_film', 'tidewater', 'songbox')).toBeUndefined()
  expect(vote('harbor')).toBeUndefined()
})

test('guests alone do not name a work: half the cast must have a home, or half its leads come from there', () => {
  const guest = { home: 'songbox', lead: false }
  const own = { home: undefined, lead: false }
  const vote = (...cast: Parameters<typeof votedBy>[0]) => votedBy(cast, new Map())
  expect(vote(guest, guest, own, own)).toBe('songbox')
  expect(vote(guest, guest, own, own, own)).toBeUndefined()
  expect(vote(guest, guest, own, own, { home: undefined, lead: true })).toBeUndefined()
  expect(vote(guest, own, own, own, { home: 'songbox', lead: true })).toBe('songbox')
})

test('a franchise is itself, not the one of its works its name finds, and takes the names and the parts of the item with its tag', () => {
  const { union, graph } = link(
    [
      game('bangumi:1', '港町異聞', 2002, 3000),
      game('bangumi:2', '港町夜話', 2004, 2000),
      game('bangumi:3', '港町食堂', 2021, 1200),
      game('bangumi:4', '星歌', 2010, 800),
      copyright('harbor', 90000, [], '港町食堂'),
      copyright('harbor_1', 900, ['harbor'], '港町異聞'),
      copyright('harbor_2', 800, ['harbor'], '港町夜話'),
      copyright('harbor_diner', 200, ['harbor'], '港町食堂'),
      copyright('starsong', 700, [], '星歌'),
      staged('wikidata', {
        id: 'wikidata:Q1',
        kind: 'work',
        names: [],
        refs: ['danbooru:harbor'],
        parts: ['bangumi:4', 'igdb:5'],
      }),
    ],
    false,
    counts(),
  )
  expect(graph.families.get('danbooru:harbor')).toMatchObject({ works: [], parts: ['work|bangumi:4', 'work|igdb:5'] })
  expect(union.anchorOf(node('work', 'wikidata:Q1'))).toBe('work|danbooru:harbor')
  expect(graph.families.get('danbooru:harbor_diner')?.works).toEqual(['work|bangumi:3'])
  expect(graph.families.get('danbooru:starsong')?.head).toBe('work|bangumi:4')
})

test('a first work of the franchise name stands for it, but not when the tag’s item is a series, nor a stranger of that name', () => {
  const named = (...works: Staged[]) =>
    link(
      [
        ...works,
        game('bangumi:9', '港町アーケード', 2008, 500),
        copyright('harbor', 9000, [], '港町'),
        copyright('harbor_arcade', 900, ['harbor'], '港町アーケード'),
      ],
      false,
      counts(),
    ).graph.families.get('danbooru:harbor')
  const first = game('bangumi:1', '港町', 1999, 300, ['bangumi:9'])
  expect(named(first)?.works).toEqual(['work|bangumi:1'])
  const series = staged('wikidata', { id: 'danbooru:harbor', attach: true, nature: 'franchise', names: [] })
  expect(named(first, series)).toMatchObject({ works: [], loose: ['work|bangumi:1'] })
  const manga = game('bangumi:0', '港町', 1999, 20, ['bangumi:1'])
  expect(named(manga, first)?.head).toBe('work|bangumi:1')
  const stranger = named(game('bangumi:1', '港町', 1999, 300))
  expect(stranger?.works).toEqual([])
  expect(stranger?.loose).toEqual([])
})
