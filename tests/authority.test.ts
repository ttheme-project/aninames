import { expect, test } from 'bun:test'
import fc from 'fast-check'
import { type AuthorityWork, authorityProblems, readAuthority, readWork, withLeads } from '../src/authority.ts'
import { entryOf } from '../src/sources/fribb.ts'

const FILE = 'lumen-song.toml'

test('a work file reads its keys and turns every site into a list', () => {
  const work = readWork(
    FILE,
    `name = "Lumen Song"
native = "ルーメンの歌"
danbooru = "lumen_song"
lead = "lumen-song/aria"

[art]
steam = "420"

[[character]]
id = "aria"
native = ["アリア"]
danbooru = "aria_(lumen_song)"
sites = { konachan = "aria", yande = ["aria", "aria_lumen"] }
anilist = 12
`,
  )
  expect(work).toEqual({
    id: 'lumen-song',
    name: 'Lumen Song',
    native: 'ルーメンの歌',
    danbooru: 'lumen_song',
    lead: 'lumen-song/aria',
    art: { steam: '420' },
    characters: [
      {
        id: 'aria',
        native: ['アリア'],
        danbooru: 'aria_(lumen_song)',
        sites: { konachan: ['aria'], yande: ['aria', 'aria_lumen'] },
        anilist: 12,
      },
    ],
  })
})

test('a key the file does not take, or a value in the wrong form, stops it', () => {
  expect(() => readWork(FILE, 'name = "Lumen Song"\ncolour = "red"\n')).toThrow('colour')
  expect(() => readWork(FILE, 'name = "Lumen Song"\n[art]\ntmdb = "890"\n')).toThrow('art.tmdb')
  expect(() => readWork(FILE, 'name = "Lumen Song"\n[art]\npicture = "http://example.test/a.png"\n')).toThrow(
    'art.picture',
  )
  expect(() => readWork(FILE, 'native = "ルーメン"\n')).toThrow('name')
  expect(() => readWork('Lumen Song.toml', 'name = "Lumen Song"\n')).toThrow('its name')
})

const work = (id: string, rest: Partial<AuthorityWork> = {}): AuthorityWork => ({
  id,
  name: id,
  characters: [],
  ...rest,
})

test('the works hold together: one tag, one subject', () => {
  expect(
    authorityProblems([
      work('lumen-song', { danbooru: 'lumen', characters: [{ id: 'aria', danbooru: 'aria_(lumen)' }] }),
      work('briarwood-rocks', { characters: [{ id: 'aria', danbooru: 'aria_(lumen)' }, { id: 'tess' }] }),
    ]),
  ).toEqual(['briarwood-rocks/aria: danbooru "aria_(lumen)" is lumen-song/aria already'])
})

test('a work names the Bangumi works under its tag that no rule puts there, and needs the tag for it', () => {
  const lumen = readWork('lumen-song.toml', 'name = "Lumen Song"\ndanbooru = "lumen_song"\nworks = [123, 45]')
  expect(lumen.works).toEqual([123, 45])
  expect(authorityProblems([lumen])).toEqual([])
  const bare = readWork('lumen-song.toml', 'name = "Lumen Song"\nworks = [123]')
  expect(authorityProblems([bare])).toEqual(['lumen-song: works needs a danbooru tag to go under'])
  expect(() => readWork('lumen-song.toml', 'name = "Lumen Song"\nworks = ["w/bangumi:1"]')).toThrow('works[0]')
})

test('a character with a tag takes its full name, and another work must exist', () => {
  expect(
    authorityProblems([work('lumen-song', { characters: [{ id: 'aria', danbooru: 'aria_star', also: ['nowhere'] }] })]),
  ).toEqual([
    'lumen-song/aria: its id must be its danbooru tag\'s full name, "aria-star"',
    'lumen-song/aria: also names "nowhere", no other work',
  ])
})

test('a lead names the work or one of its characters', () => {
  expect(
    authorityProblems([
      work('lumen-song', { lead: 'lumen-song/aria', characters: [{ id: 'aria' }] }),
      work('briarwood-rocks', { lead: 'briarwood-rocks/tess' }),
      work('moonlit-harbor', { lead: 'lumen-song' }),
    ]),
  ).toEqual([
    'briarwood-rocks: lead "briarwood-rocks/tess" names neither it nor one of its characters',
    'moonlit-harbor: lead "lumen-song" names neither it nor one of its characters',
  ])
})

test('the authority in this repository holds together', () => {
  expect(readAuthority().length).toBeGreaterThan(0)
})

test('a TMDB number in the id map, one or a list, becomes one id of the first number, a series before a film', () => {
  const ids = fc.option(
    fc.oneof(
      fc.integer({ min: 1, max: 9_999_999 }),
      fc.array(fc.integer({ min: 1, max: 9_999_999 }), { minLength: 1 }),
    ),
    { nil: undefined },
  )
  const first = (value: number | number[]) => (Array.isArray(value) ? value[0] : value)
  fc.assert(
    fc.property(ids, ids, (tv, movie) => {
      const id = entryOf({ anilist_id: 1, themoviedb_id: { ...(tv ? { tv } : {}), ...(movie ? { movie } : {}) } })?.id
      expect(id).toBe(tv ? `tmdb:tv/${first(tv)}` : movie ? `tmdb:movie/${first(movie)}` : undefined)
      if (id) expect(id).toMatch(/^tmdb:(tv|movie)\/[1-9][0-9]*$/)
    }),
  )
})

test('the id map gives a work its TMDB number through the numbers it shares', () => {
  expect(entryOf({ anilist_id: 7, mal_id: 8, themoviedb_id: { tv: 9 } })).toEqual({
    id: 'tmdb:tv/9',
    kind: 'work',
    attach: true,
    refs: ['anilist:7', 'mal:8'],
    names: [],
  })
  expect(entryOf({ anidb_id: 7, themoviedb_id: { movie: 9 } })?.id).toBe('tmdb:movie/9')
  expect(entryOf({ anidb_id: 7, themoviedb_id: { movie: [9, 11] } })?.id).toBe('tmdb:movie/9')
  expect(entryOf({ anilist_id: 7 })).toBeUndefined()
  expect(entryOf({ themoviedb_id: { tv: 9 } })).toBeUndefined()
})

test('a work lists its leads after the ones written down, each in one work and under one id', () => {
  const works = [
    work('lumen-song', { danbooru: 'lumen_song', characters: [{ id: 'aria', danbooru: 'aria_(lumen_song)' }] }),
    work('tide-voices', { danbooru: 'tide_voices' }),
  ]
  const lead = (tag: string, home: string, ...rest: string[]) => ({ tags: [tag, ...rest] as const, home })
  const listed = withLeads(
    works,
    new Map([
      [
        'lumen-song',
        [
          lead('aria_(winter)', 'lumen_song', 'aria_(lumen_song)'),
          lead('aria', 'lumen_song'),
          lead('nagi', 'tide_voices'),
          { ...lead('mio_(lumen_song)', 'lumen_song'), native: 'ミオ' },
        ],
      ],
      ['tide-voices', [lead('nagi', 'tide_voices')]],
    ]),
  )
  expect(listed.map(({ characters }) => characters)).toEqual([
    [
      { id: 'aria', danbooru: 'aria_(lumen_song)' },
      { id: 'mio', native: ['ミオ'], danbooru: 'mio_(lumen_song)' },
    ],
    [{ id: 'nagi', danbooru: 'nagi' }],
  ])
  expect(authorityProblems(listed)).toEqual([])
})
