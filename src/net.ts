import { mkdir, rename, rm, stat, utimes } from 'node:fs/promises'
import { dirname } from 'node:path'
import { USER_AGENT } from './model.ts'

export function request(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, headers: { 'User-Agent': USER_AGENT, ...init.headers } })
}

export async function download(url: string, path: string): Promise<void> {
  await save(await request(url), url, path)
}

async function save(res: Response, url: string, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  if (!res.ok || !res.body) {
    throw new Error(`aninames: ${url} answered ${res.status}`)
  }
  const part = `${path}.part`
  const sink = Bun.file(part).writer()
  for await (const chunk of res.body) sink.write(chunk)
  await sink.end()
  await rename(part, path)
}

export async function downloadChanged(url: string, path: string, days: number): Promise<void> {
  if (await fresh(path, days)) return
  const mark = Bun.file(`${path}.etag`)
  const known = (await Bun.file(path).exists()) && (await mark.exists()) ? await mark.text() : undefined
  const res = await request(url, known ? { headers: { 'If-None-Match': known } } : {})
  if (known && res.status === 304) {
    await touch(path)
    return
  }
  await rm(`${path}.etag`, { force: true })
  await save(res, url, path)
  const etag = res.headers.get('etag')
  if (etag) await Bun.write(`${path}.etag`, etag)
}

export async function versionOf(urls: readonly string[]): Promise<string | undefined> {
  const tags = await Promise.all(
    urls.map(async (url) => {
      const res = await request(url, { method: 'HEAD' })
      return res.ok ? res.headers.get('etag') : null
    }),
  )
  return tags.every(Boolean) ? tags.join(' ') : undefined
}

export async function versionHeld(paths: readonly string[]): Promise<string | undefined> {
  const marks = paths.map((path) => Bun.file(`${path}.etag`))
  const held = await Promise.all(marks.map(async (mark) => ((await mark.exists()) ? mark.text() : undefined)))
  return held.every(Boolean) ? held.join(' ') : undefined
}

export async function fresh(path: string, days: number): Promise<boolean> {
  return recent(await receivedAt(path), days)
}

export async function touch(path: string): Promise<void> {
  const now = new Date()
  await utimes(path, now, now)
}

const fingerprint = (question: string) => new Bun.CryptoHasher('sha256').update(question).digest('hex')

export async function noteAsked(path: string, question: string): Promise<void> {
  await Bun.write(`${path}.asked`, fingerprint(question))
}

export async function receivedAt(path: string, question?: string): Promise<number> {
  const info = await stat(path).catch(() => undefined)
  if (!info) return 0
  if (question === undefined) return info.mtimeMs
  const asked = await Bun.file(`${path}.asked`)
    .text()
    .catch(() => undefined)
  return asked === fingerprint(question) ? info.mtimeMs : 0
}

export function recent(time: number, days: number): boolean {
  return Date.now() - time < days * 86_400_000
}

export async function json<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await request(url, init)
  if (!res.ok) {
    throw new Error(`aninames: ${url} answered ${res.status}`)
  }
  return (await res.json()) as T
}

export function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message.replace(/^aninames: /, '') : String(error)
}

export function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms))
}
