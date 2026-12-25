import { expect, test } from 'bun:test'
import fc from 'fast-check'
import { calledAlone, isKnown, seatOf, soundsOf, spellingsOf } from '../src/alone.ts'
import type { Staged } from '../src/build.ts'
import { NO_COPYRIGHTS } from '../src/copyrights.ts'
import type { Entry, Ref } from '../src/model.ts'
import { characterKey, link, nestedIn } from '../src/spine.ts'
import { node } from '../src/union.ts'

test('a name key ranks a full Japanese name over a long kana one, a two-word Latin one, a given name and one word', () => {
  expect(characterKey('我妻善逸')).toEqual({ key: 'ja|我妻善逸', level: 4 })
  expect(characterKey('ユーフェミア・リ・ブリタニア')?.level).toBe(4)
  expect(characterKey('セーラーマーキュリー')?.level).toBe(3)
  expect(characterKey('Zenitsu Agatsuma')).toEqual({ key: 'latin|agatsuma zenitsu', level: 2 })
  expect(characterKey('ジェリー')).toEqual({ key: 'ja|じぇりー', level: 1 })
  expect(characterKey('レム')?.level).toBe(0)
  expect(characterKey('D.Va')).toEqual({ key: 'latin|dva', level: 0 })
  expect(characterKey('rem (re:zero)')?.key).toBe(characterKey('Rem')?.key)
})

const staged = (source: string, entry: Entry): Staged => ({
  source,
  layer: source === 'bangumi' || source === 'danbooru' ? 'unlicensed' : 'core',
  entry,
  popularity: 0,
})

test('what Bangumi lacks makes no entity unless it is a franchise or a well drawn character; others join one by an id, a title or a name no other Bangumi entry in reach has', () => {
  const { union } = link([
    staged('bangumi', {
      id: 'bangumi:247',
      kind: 'work',
      names: [{ text: '銀魂', kind: 'official' }],
      type: 'TV',
      year: 2006,
    }),
    staged('bangumi', {
      id: 'bangumi:11834',
      kind: 'work',
      names: [{ text: '銀魂', kind: 'official' }],
      type: 'TV',
      year: 2011,
    }),
    staged('bangumi', {
      id: 'bangumi:140001',
      kind: 'work',
      names: [
        { text: 'Re:ゼロから始める異世界生活', kind: 'official' },
        { text: 'Re:Zero', lang: 'en', kind: 'synonym' },
      ],
      type: 'TV',
      year: 2016,
    }),
    staged('bangumi', { id: 'bangumi:9', kind: 'work', names: [{ text: '別の作品', kind: 'official' }], type: 'TV' }),
    staged('bangumi', {
      id: 'bangumi:1',
      kind: 'character',
      names: [{ text: 'レム', kind: 'official' }],
      works: ['bangumi:140001'],
    }),
    staged('bangumi', {
      id: 'bangumi:2',
      kind: 'character',
      names: [{ text: 'レム', kind: 'official' }],
      works: ['bangumi:9'],
    }),
    staged('bangumi', {
      id: 'bangumi:3',
      kind: 'character',
      names: [{ text: '後藤ひとり', kind: 'official' }],
      works: ['bangumi:9'],
    }),
    staged('wikidata', {
      id: 'wikidata:Q1',
      kind: 'work',
      names: [],
      refs: ['bangumi:247', 'bangumi:11834', 'mal:918'],
    }),
    staged('aod', { id: 'mal:918', kind: 'work', names: [{ text: '銀魂', kind: 'main' }], year: 2006 }),
    staged('aod', { id: 'mal:28977', kind: 'work', names: [{ text: '銀魂', kind: 'main' }], year: 2011 }),
    staged('anidb', { id: 'anidb:1', kind: 'work', names: [{ text: '銀魂', kind: 'main' }] }),
    staged('danbooru', {
      id: 'danbooru:rem_(re:zero)',
      kind: 'character',
      names: [{ text: 'レム', lang: 'ja', kind: 'synonym' }],
    }),
    staged('danbooru', {
      id: 'danbooru:gotoh_hitori',
      kind: 'character',
      names: [{ text: '後藤ひとり', lang: 'ja', kind: 'synonym' }],
    }),
    staged('danbooru', {
      id: 'danbooru:rem_(cosplay)',
      kind: 'character',
      names: [{ text: 'レム', lang: 'ja', kind: 'synonym' }],
    }),
  ])
  const anchor = (kind: 'work' | 'character', id: string) => union.anchorOf(node(kind, id))
  expect(anchor('work', 'wikidata:Q1')).toBe('work|bangumi:247')
  expect(anchor('work', 'bangumi:11834')).toBe('work|bangumi:11834')
  expect(union.refused).toBe(1)
  expect(anchor('work', 'mal:918')).toBe('work|bangumi:247')
  expect(anchor('work', 'mal:28977')).toBe('work|bangumi:11834')
  expect(anchor('work', 'anidb:1')).toBeUndefined()
  expect(anchor('character', 'danbooru:rem_(re:zero)')).toBe('character|bangumi:1')
  expect(anchor('character', 'danbooru:gotoh_hitori')).toBe('character|bangumi:3')
  expect(anchor('character', 'danbooru:rem_(cosplay)')).toBeUndefined()
})

test('a Latin name nests in another exactly when its words are a part of the other’s, never by letters inside a word', () => {
  const key = (words: string[]) => `latin|${[...words].sort().join(' ')}`
  const words = fc.uniqueArray(fc.constantFrom('arc', 'jeanne', 'dark', 'alter', 'rin', 'karin', 'tohsaka', 'aka'), {
    minLength: 1,
    maxLength: 5,
  })
  fc.assert(
    fc.property(words, words, (long, short) => {
      const inside = short.every((word) => long.includes(word))
      expect(nestedIn(key(long), key(short))).toBe(inside && short.length < long.length)
    }),
    { numRuns: 500 },
  )
})

test('a name nests in a longer one of its script, by its words in Latin', () => {
  expect(nestedIn('ja|じゃんぬだるくおるた', 'ja|じゃんぬだるく')).toBe(true)
  expect(nestedIn('latin|arc dark jeanne', 'latin|arc jeanne')).toBe(true)
  expect(nestedIn('latin|arc jeanne', 'latin|arc jeanne')).toBe(false)
  expect(nestedIn('ja|じゃんぬ', 'latin|jeanne')).toBe(false)
})

test('a series no catalog names joins what stands for the tag of its name that holds the most of its parts, else stays out', () => {
  const work = (id: Ref, text: string, extra: Partial<Entry> = {}) =>
    staged('bangumi', { id, kind: 'work', names: [{ text, lang: 'en', kind: 'synonym' }], type: 'GAME', ...extra })
  const family = (tag: string) =>
    staged('danbooru', {
      id: `danbooru:${tag}`,
      kind: 'work',
      attach: true,
      family: true,
      names: [{ text: tag, kind: 'main' }],
    })
  const series = (id: Ref, text: string, parts: Ref[]) =>
    staged('wikidata', { id, kind: 'work', names: [{ text, lang: 'en', kind: 'official' }], parts })
  const { union } = link([
    work('bangumi:370', 'Taiko no Tatsujin DS', { year: 2007 }),
    work('bangumi:38303', 'Chibi Dragon', { related: ['bangumi:370'], year: 2016 }),
    work('bangumi:5', 'Groove Coaster', { year: 2011 }),
    family('taiko_no_tatsujin'),
    family('taiko_no_tatsujin_(2016)'),
    family('groove_coaster'),
    series('wikidata:Q1198152', 'Taiko no Tatsujin', ['bangumi:38303', 'bangumi:5', 'wikidata:Q404']),
    series('wikidata:Q2', 'Taiko no Tatsujin', ['bangumi:5']),
    series('wikidata:Q3', 'Namco Arcade', ['bangumi:38303']),
  ])
  expect(union.anchorOf(node('work', 'wikidata:Q1198152'))).toBe('work|bangumi:370')
  expect(union.anchorOf(node('work', 'wikidata:Q2'))).toBeUndefined()
  expect(union.anchorOf(node('work', 'wikidata:Q3'))).toBeUndefined()
})

test('a character joins the one of the cast spelled the same, stands alone when nobody is like it, and neither when unsure', () => {
  const called = (...texts: string[]) => {
    const names = texts.map((text) => ({ text, kind: 'synonym' as const }))
    return { spelled: spellingsOf(names), sounds: soundsOf(names) }
  }
  const person = (root: string, tagged: boolean, ...texts: string[]) => ({ root, tagged, ...called(...texts) })
  const w = called('w (tide)')
  expect(seatOf(w, [person('1', false, 'W'), person('2', false, 'Wren')])).toEqual({ of: '1' })
  expect(seatOf(w, [person('1', true, 'W')])).toBe('unsure')
  expect(seatOf(w, [person('1', false, 'W'), person('2', false, 'W（影）')])).toBe('unsure')
  expect(seatOf(called('captain harbor'), [person('1', false, 'Nell Pike / Captain Harbor')])).toBe('unsure')
  expect(seatOf(called('captain harbor'), [person('1', true, 'Nell Pike / Captain Harbor')])).toBe('alone')
  expect(seatOf(called('港野ナギ'), [person('1', false, '港'), person('2', false, 'ナ')])).toBe('alone')
  expect(seatOf(called('minatono nagi'), [person('1', false, 'ミナトノ・ナギ')])).toEqual({ of: '1' })
  expect(seatOf(called('minatono nagi'), [person('1', true, 'ミナトノ・ナギ')])).toBe('alone')
})

test('a character is known by a hundred posts, by a leading part of its series, or by twenty and a page that lists it, if a namesake there could be told', () => {
  const standing = { posts: 0, share: 0, vouched: false, comparable: true }
  expect(isKnown({ ...standing, posts: 100, comparable: false })).toBe(true)
  expect(isKnown({ ...standing, posts: 12, share: 0.15 })).toBe(true)
  expect(isKnown({ ...standing, posts: 12, share: 0.15, comparable: false })).toBe(false)
  expect(isKnown({ ...standing, posts: 20, vouched: true })).toBe(true)
  expect(isKnown({ ...standing, posts: 19, vouched: true })).toBe(false)
  expect(isKnown({ ...standing, posts: 99, share: 0.14 })).toBe(false)
})

test('a well drawn character Bangumi lacks is one of its own, which its costumes and what other sources call it join', () => {
  const drawn = (posts: number, ...works: [string, number][]) => ({ posts, works })
  const copyrights = {
    ...NO_COPYRIGHTS,
    characters: new Map([
      ['harbor_nagi', drawn(400, ['tide_voices', 400])],
      ['harbor_nagi_(winter)', drawn(120, ['tide_voices', 120])],
      ['quill_(tide)', drawn(40, ['tide_voices', 40])],
      ['lantern_mio', drawn(300, ['tide_voices', 280])],
    ]),
  }
  const { union, graph } = link(
    [
      staged('bangumi', {
        id: 'bangumi:1',
        kind: 'work',
        names: [{ text: 'Tide Voices', kind: 'official' }],
        type: 'GAME',
      }),
      staged('bangumi', {
        id: 'bangumi:2',
        kind: 'character',
        names: [{ text: '灯野ミオ', kind: 'official' }],
        works: ['bangumi:1'],
      }),
      staged('danbooru', {
        id: 'danbooru:tide_voices',
        kind: 'work',
        attach: true,
        family: true,
        names: [{ text: 'tide voices', kind: 'main' }],
        link: ['Tide Voices'],
      }),
      staged('danbooru', {
        id: 'danbooru:harbor_nagi',
        kind: 'character',
        rank: 500,
        names: [
          { text: 'harbor nagi', kind: 'main' },
          { text: '港野ナギ', lang: 'ja', kind: 'synonym' },
        ],
      }),
      staged('authority', {
        id: 'authority:tide-voices/harbor-nagi',
        kind: 'character',
        attach: true,
        refs: ['danbooru:harbor_nagi'],
        names: [{ text: '港野ナギ', kind: 'official' }],
      }),
      staged('danbooru', {
        id: 'danbooru:harbor_nagi_(winter)',
        kind: 'character',
        rank: 150,
        within: ['danbooru:harbor_nagi'],
        names: [{ text: 'harbor nagi (winter)', kind: 'main' }],
      }),
      staged('danbooru', {
        id: 'danbooru:quill_(tide)',
        kind: 'character',
        rank: 60,
        names: [{ text: 'quill (tide)', kind: 'main' }],
      }),
      staged('danbooru', {
        id: 'danbooru:lantern_mio',
        kind: 'character',
        rank: 300,
        names: [
          { text: 'lantern mio', kind: 'main' },
          { text: '灯野ミオ', lang: 'ja', kind: 'synonym' },
        ],
      }),
      staged('wikidata', {
        id: 'wikidata:Q1',
        kind: 'character',
        names: [
          { text: '港野ナギ', lang: 'ja', kind: 'official' },
          { text: '미나토노 나기', lang: 'ko', kind: 'official' },
        ],
        works: ['bangumi:1'],
      }),
    ],
    false,
    copyrights,
  )
  const at = (id: Ref) => union.anchorOf(node('character', id))
  const nagi = node('character', 'danbooru:harbor_nagi')
  expect(at('danbooru:harbor_nagi')).toBe(nagi)
  expect(at('danbooru:harbor_nagi_(winter)')).toBe(nagi)
  expect(at('wikidata:Q1')).toBe(nagi)
  expect(at('danbooru:quill_(tide)')).toBeUndefined()
  expect(at('danbooru:lantern_mio')).toBe(node('character', 'bangumi:2'))
  expect([...graph.alone.values()]).toEqual([['tide_voices']])
})

test('a character of its own goes by its tag and the first name of each language that is no line of a fan, the rest only finding it', () => {
  const said = (text: string, lang?: string) => ({ text, kind: 'synonym' as const, ...(lang ? { lang } : {}) })
  const { own, rest } = calledAlone([
    { text: "tide-runner nell o'pike (harbor)", kind: 'main' },
    said('ネルあーと', 'ja'),
    said('港の皆もネルの絵をたくさん描く', 'ja'),
    said('港野ネル(港の声)', 'ja'),
    said('ねるる', 'ja'),
    said('넬', 'ko'),
  ])
  expect(own.slice(1)).toEqual([
    { text: "Tide-Runner Nell O'pike", lang: 'en', kind: 'official' },
    { text: '港野ネル', lang: 'ja', kind: 'official' },
    { text: '넬', lang: 'ko', kind: 'official' },
  ])
  expect(rest).toHaveLength(5)
  expect(rest.some((name) => 'lang' in name)).toBe(false)
})
