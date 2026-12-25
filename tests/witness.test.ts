import { expect, test } from 'bun:test'
import type { Staged } from '../src/build.ts'
import { type Copyrights, NO_COPYRIGHTS } from '../src/copyrights.ts'
import type { Entry, Ref } from '../src/model.ts'
import { pairsOf } from '../src/sources/cast.ts'
import { linksOf } from '../src/sources/danbooru.ts'
import { link } from '../src/spine.ts'
import { node } from '../src/union.ts'
import { isStranger, seriesOf, sharedWorks, type Witness, witnessesOf } from '../src/witness.ts'

const staged = (source: string, entry: Entry): Staged => ({ source, layer: 'unlicensed', entry, popularity: 0 })

const work = (id: string, title: string) =>
  staged('bangumi', { id: `bangumi:${id}`, kind: 'work', names: [{ text: title, kind: 'official' }], type: 'GAME' })

const person = (id: string, name: string, ...works: string[]) =>
  staged('bangumi', {
    id: `bangumi:${id}`,
    kind: 'character',
    names: [{ text: name, kind: 'official' }],
    works: works.map((at): Ref => `bangumi:${at}`),
  })

const series = (tag: string, title: string, ...cast: string[]) =>
  staged('danbooru', {
    id: `danbooru:${tag}`,
    kind: 'work',
    attach: true,
    family: true,
    names: [{ text: tag.replaceAll('_', ' '), kind: 'main' }],
    link: [title],
    cast: cast.map((at): Ref => `danbooru:${at}`),
  })

const drawing = (tag: string, name: string, rank: number, ...from: string[]) =>
  staged('danbooru', {
    id: `danbooru:${tag}`,
    kind: 'character',
    rank,
    names: [
      { text: tag.replaceAll('_', ' '), kind: 'main' },
      { text: name, lang: 'ja', kind: 'synonym' },
    ],
    from: from.map((at): Ref => `danbooru:${at}`),
  })

const counted = (sizes: Record<string, number>, characters: Record<string, [number, [string, number][]]>) => ({
  ...NO_COPYRIGHTS,
  sizes: new Map(Object.entries(sizes)),
  characters: new Map(Object.entries(characters).map(([tag, [posts, works]]) => [tag, { posts, works }])),
})

const placed = (all: Staged[], copyrights: Copyrights = NO_COPYRIGHTS) => {
  const { union, graph } = link(all, false, copyrights)
  return { graph, at: (tag: string) => union.anchorOf(node('character', `danbooru:${tag}`)) }
}

test('the mascots of a series Bangumi gives no cast are its own, and a namesake from another work is not', () => {
  const { at, graph } = placed(
    [
      work('1', '港の太鼓'),
      work('2', '灯台の拳'),
      person('3', 'ひょうとこ', '2'),
      series('harbor_drums', '港の太鼓', 'harbor_don'),
      series('lantern_fist', '灯台の拳'),
      drawing('harbor_don', '港どん', 150, 'harbor_drums'),
      drawing('harbor_katsu', '港かつ', 49, 'quay_company', 'harbor_drums'),
      drawing('mask_kid_(harbor_drums)', 'ひょうとこ', 6),
      series('quay_company', '波止場社'),
    ],
    counted(
      { harbor_drums: 276 },
      {
        harbor_don: [150, [['harbor_drums', 150]]],
        harbor_katsu: [49, [['harbor_drums', 49]]],
        'mask_kid_(harbor_drums)': [6, [['harbor_drums', 6]]],
      },
    ),
  )
  expect(at('harbor_don')).toBe(node('character', 'danbooru:harbor_don'))
  expect(at('harbor_katsu')).toBe(node('character', 'danbooru:harbor_katsu'))
  expect(at('mask_kid_(harbor_drums)')).toBeUndefined()
  expect([...graph.alone.values()]).toEqual([['harbor_drums'], ['harbor_drums']])
})

test('a one-word name with a qualifier nobody can place joins no character Bangumi-wide, a full one does', () => {
  const { at } = placed([
    work('1', '灯台の拳'),
    person('2', 'バキ', '1'),
    person('3', '灯野ミオ', '1'),
    drawing('baki_(some_artist)', 'バキ', 30),
    drawing('lantern_mio_(some_artist)', '灯野ミオ', 30),
    drawing('baki', 'バキ', 90),
  ])
  expect(at('baki_(some_artist)')).toBeUndefined()
  expect(at('lantern_mio_(some_artist)')).toBe(node('character', 'bangumi:3'))
  expect(at('baki')).toBe(node('character', 'bangumi:2'))
})

test('full names that agree on a work tie their series to it, though no title does', () => {
  const cast = ['灯野ミオ', '港野ナギ', '波多野ルイ']
  const tags = ['lantern_mio', 'harbor_nagi', 'hatano_rui']
  const all = [
    work('1', 'ゼロの灯台'),
    work('2', '別の港'),
    ...cast.map((name, at) => person(`${at + 10}`, name, '1')),
    series('familiar_of_zero', '零之灯塔', ...tags),
    series('other_harbor', '別の港'),
    series('lantern_show', 'ゼロの灯台'),
    ...tags.map((tag, at) => drawing(tag, cast[at] ?? '', 200, 'familiar_of_zero')),
  ]
  expect(tags.map(placed(all).at)).toEqual([10, 11, 12].map((id) => node('character', `bangumi:${id}`)))
  const alone = all.filter(({ entry }) => !['danbooru:harbor_nagi', 'danbooru:hatano_rui'].includes(entry.id))
  expect(placed(alone).at('lantern_mio')).toBe(node('character', 'danbooru:lantern_mio'))
})

test('a namesake is a stranger when no witness backs it: a short name by one denial, a full one by a page, its own tag, two of them or a cast it is not in', () => {
  const said = (...denied: Witness[]) => ({ backed: [], denied })
  expect(isStranger({ backed: ['list'], denied: ['posts', 'page'] }, false, true)).toBe(false)
  expect(isStranger(said(), false, true)).toBe(false)
  expect(isStranger(said('posts'), false, false)).toBe(true)
  expect(isStranger(said('posts'), true, false)).toBe(false)
  expect(isStranger(said('posts'), true, true)).toBe(true)
  expect(isStranger(said('posts', 'list'), true, false)).toBe(true)
  expect(isStranger(said('page'), true, false)).toBe(true)
  expect(isStranger(said('name'), true, false)).toBe(true)
})

test('the posts say what series a character is of; a few of them leave it to its name, and none to the pages', () => {
  const tell = witnessesOf(
    [
      series('harbor', '港', 'mio_(quay)', 'rui', 'voice_of_mio'),
      series('quay', '波止場'),
      drawing('rui', 'ルイ', 9, 'quay', 'harbor'),
      drawing('nagi', 'ナギ', 9, 'quay', 'harbor'),
    ],
    counted(
      {},
      {
        mio: [100, [['harbor', 100]]],
        'mio_(quay)': [5, [['harbor', 3]]],
        voice_of_mio: [40, [['harbor', 9]]],
      },
    ),
  )
  expect(seriesOf(tell(['mio']))).toEqual(['harbor'])
  expect(seriesOf(tell(['mio_(quay)']))).toEqual(['quay'])
  expect(seriesOf(tell(['voice_of_mio']))).toEqual([])
  expect(seriesOf(tell(['rui']))).toEqual(['harbor'])
  expect(seriesOf(tell(['nagi']))).toEqual(['quay'])
})

test('a qualifier names the tag of a whole series by its plain name, unless a tag of that name is another', () => {
  const whole = series('harbor_rider_(series)', '港のライダー')
  const kohana = ['kohana_(harbor_rider)']
  expect(seriesOf(witnessesOf([whole], NO_COPYRIGHTS)(kohana))).toEqual(['harbor_rider_(series)'])
  for (const all of [
    [whole, series('harbor_rider', '港のライダー 第1話')],
    [series('harbor_rider', '港のライダー 第1話'), whole],
  ]) {
    expect(seriesOf(witnessesOf(all, NO_COPYRIGHTS)(kohana))).toEqual(['harbor_rider'])
  }
})

test('three of a cast and a third of it share a work, fewer do not', () => {
  const of = (...works: string[]) => ({ tags: ['harbor'], works: new Set(works) })
  expect(sharedWorks([of('a'), of('a', 'b'), of('a')])).toEqual(new Map([['harbor', new Set(['a'])]]))
  expect(sharedWorks([of('a'), of('a')])).toEqual(new Map())
  expect(sharedWorks([...Array(3).fill(of('a')), ...Array(7).fill(of('c'))])).toEqual(
    new Map([['harbor', new Set(['c'])]]),
  )
})

test('a wiki page links tags by their names, whatever it shows for them', () => {
  expect(
    linksOf('* [[Lina Inverse]]\n* [[sherra_(slayers)|Sherra]] [[Rei (milgram)|]]\n[[touhou#dtext-cast|x]]'),
  ).toEqual(['lina_inverse', 'sherra_(slayers)', 'rei_(milgram)', 'touhou'])
})

test('a cast line gives the names called between a character and its Japanese one', () => {
  const read = (line: string) => [...pairsOf('목록', line)].map(({ ko, ja, also }) => [ko, ja, also])
  expect(read(';항구 동 (동이) (港どん)')).toEqual([['항구 동', '港どん', ['동이']]])
  expect(read(';항구 이누(港イヌ)')).toEqual([['항구 이누', '港イヌ', []]])
  expect(read(';나(주인공)({{lang|ja|吾輩}})')).toEqual([['나', '吾輩', []]])
})
