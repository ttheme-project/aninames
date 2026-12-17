import { afterEach, expect, test } from 'bun:test'
import {
  anilistCharacter,
  bangumiCharacter,
  characterPicture,
  keyArtOf,
  liveCharacterFile,
  picksOf,
} from '../src/client/pictures.ts'

const NOW = { tries: 1, timeout: 1000 }

const real = globalThis.fetch

afterEach(() => {
  globalThis.fetch = real
})

function answering(routes: Record<string, () => Response>): string[] {
  const asked: string[] = []
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input)
    asked.push(url)
    const route = Object.keys(routes).find((part) => url.includes(part))
    return route ? (routes[route] as () => Response)() : new Response('{}', { status: 404 })
  }) as typeof fetch
  return asked
}

test('picks take a series over a film, an anime over a manga, and every other number first come', () => {
  expect(
    picksOf([
      { refs: ['tmdb:movie/5', 'anilist:manga/8', 'steam:420', 'bangumi:3'] },
      { refs: ['tmdb:tv/9', 'anilist:7', 'igdb:starfall-arena'] },
    ]),
  ).toEqual({ tmdb: 'tv/9', anilist: 7, steam: '420', igdb: 'starfall-arena', bangumi: 3 })
  expect(picksOf([])).toEqual({})
})

test('a character gives its numbers and the address of its Bangumi picture', () => {
  const member = { refs: ['anilist:12', 'bangumi:34'] }
  expect(anilistCharacter(member)).toBe(12)
  expect(bangumiCharacter(member)).toBe(34)
  expect(anilistCharacter({ refs: ['anilist:manga/12'] })).toBeNull()
  expect(characterPicture(34)).toBe('https://api.bgm.tv/v0/characters/34/image?type=medium')
})

test('a hand picture answers first, and nothing is asked of the network', async () => {
  const asked = answering({})
  const art = await keyArtOf([{ picture: 'https://example.test/hand.png', tmdb: 'tv/1' }], { tmdb: 'key' }, NOW)
  expect(art).toEqual({
    value: { src: 'https://example.test/hand.png', srcset: null, from: 'hand', cover: false },
    settled: true,
  })
  expect(asked).toEqual([])
})

test('the hand picks are tried before the found ones', async () => {
  const asked = answering({
    '/apps/111/': () => new Response(null, { status: 404 }),
    '/apps/222/': () => new Response(null, { status: 200 }),
  })
  const art = await keyArtOf([{ steam: '222' }, { steam: '111' }], {}, NOW)
  expect(art.value?.from).toBe('steam')
  expect(art.value?.src).toContain('/apps/222/')
  expect(asked).toHaveLength(1)
})

test('a source with no key is skipped, and a Bangumi cover comes last, marked as a cover', async () => {
  const asked = answering({
    '/subjects/77/': () => new Response(null, { status: 302, headers: { location: 'https://cdn.test/cover.jpg' } }),
    '/apps/5/': () => new Response(null, { status: 404 }),
  })
  const art = await keyArtOf([{ tmdb: 'tv/1', igdb: 'lumen', steam: '5', bangumi: 77 }], {}, NOW)
  expect(art).toEqual({
    value: { src: 'https://cdn.test/cover.jpg', srcset: null, from: 'bangumi', cover: true },
    settled: true,
  })
  expect(asked.some((url) => url.includes('themoviedb'))).toBe(false)
})

test('a visual novel shows its widest VNDB screenshot short of explicit, else such a cover, and an explicit cover keeps the Bangumi one away too', async () => {
  const shot = (id: number, width: number, sexual: number, violence = 0) => ({
    url: `https://t.vndb.org/sf/${id % 100}/${id}.jpg`,
    dims: [width, (width * 9) / 16],
    sexual,
    violence,
  })
  const vn = (image: unknown, screenshots: unknown[]) => () =>
    new Response(JSON.stringify({ results: [{ image, screenshots }] }), { status: 200 })
  const cover = { url: 'https://t.vndb.org/cv/82/95782.jpg', dims: [802, 1000], sexual: 0, violence: 0 }
  answering({
    'kana/vn': vn(cover, [shot(101, 1920, 2), shot(102, 1280, 1), shot(103, 1920, 0, 2), shot(104, 800, 0)]),
  })
  expect((await keyArtOf([{ vndb: 'v1', bangumi: 77 }], {}, NOW)).value).toEqual({
    src: 'https://t.vndb.org/sf/2/102.jpg',
    srcset: null,
    from: 'vndb',
    cover: false,
  })
  answering({ 'kana/vn': vn({ ...cover, sexual: 1 }, [shot(101, 1920, 2)]) })
  expect((await keyArtOf([{ vndb: 'v1' }], {}, NOW)).value).toEqual({
    src: cover.url,
    srcset: null,
    from: 'vndb',
    cover: true,
  })
  const bangumi = {
    '/subjects/77/': () => new Response(null, { status: 302, headers: { location: 'https://cdn.test/cover.jpg' } }),
  }
  const asked = answering({ 'kana/vn': vn({ ...cover, sexual: 2 }, []), ...bangumi })
  expect(await keyArtOf([{ vndb: 'v1', bangumi: 77 }], {}, NOW)).toEqual({ value: null, settled: true })
  expect(asked.some((url) => url.includes('/subjects/77/'))).toBe(false)
  answering({ 'kana/vn': vn(null, []), ...bangumi })
  expect((await keyArtOf([{ vndb: 'v1', bangumi: 77 }], {}, NOW)).value?.from).toBe('bangumi')
})

test('a Bangumi key goes with the cover request, which Bangumi needs for an adult work', async () => {
  const sent: (string | null)[] = []
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    sent.push(new Headers(init?.headers).get('authorization'))
    return new Response(null, { status: 302, headers: { location: 'https://cdn.test/cover.jpg' } })
  }) as typeof fetch
  await keyArtOf([{ bangumi: 77 }], { bangumi: 'secret' }, NOW)
  await keyArtOf([{ bangumi: 77 }], {}, NOW)
  expect(sent).toEqual(['Bearer secret', null])
})

test("a Bangumi cover on Bangumi's own server offers its smaller copies", async () => {
  answering({
    '/subjects/78/': () =>
      new Response(null, { status: 302, headers: { location: 'https://lain.bgm.tv/pic/cover/l/ab/cd/78_x.jpg' } }),
  })
  const art = await keyArtOf([{ bangumi: 78 }], {}, NOW)
  expect(art.value?.srcset).toBe(
    [100, 200, 400, 800]
      .map((width) => `https://lain.bgm.tv/r/${width}/pic/cover/l/ab/cd/78_x.jpg ${width}w`)
      .join(', '),
  )
})

test('an empty Bangumi picture counts as none', async () => {
  answering({
    '/characters/9/': () =>
      new Response(null, { status: 302, headers: { location: 'https://cdn.test/img/no_icon_subject.png' } }),
  })
  expect(await liveCharacterFile(9, NOW)).toEqual({ value: null, settled: true })
})

test('a failure that may pass leaves the answer unsettled, and a 404 settles it', async () => {
  answering({ '/characters/1/': () => new Response(null, { status: 500 }) })
  expect((await liveCharacterFile(1, NOW)).settled).toBe(false)
  answering({})
  expect((await liveCharacterFile(2, NOW)).settled).toBe(true)
})
