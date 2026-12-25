import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import type { Source } from './model.ts'
import { reasonOf, request, sleep } from './net.ts'
import { pick } from './sources/index.ts'
import { cached, rawDir, stagePath, writeStage } from './stage.ts'

const LATEST = 'https://github.com/ttheme-project/aninames/releases/latest/download'

export const LIST = 'kept.json'

export const WEEK = 7

const DAY = 86_400_000

const LEVEL = 9

const TRIES = 4

const PACE = 1000

const SLOW: ReadonlySet<string> = new Set(['wikidata', 'danbooru', 'anissia'])

export interface Kept {
  fetched: string
  parser: string
  entries: number
  version?: string
  dated?: string
}

interface Packed extends Kept {
  sha256: string
}

export type Plan = 'keep' | 'touch' | 'fetch'

const since = (started: number) => `${((performance.now() - started) / 1000).toFixed(1)} s`

const listPath = (name: string) => cached('stage', `${name}.json`)

export async function keptOf(name: string): Promise<Kept | undefined> {
  const [list, stage] = [Bun.file(listPath(name)), Bun.file(stagePath(name))]
  return (await list.exists()) && (await stage.exists()) ? ((await list.json()) as Kept) : undefined
}

async function write(path: string, value: unknown): Promise<void> {
  await Bun.write(`${path}.part`, `${JSON.stringify(value)}\n`)
  await rename(`${path}.part`, path)
}

const sha256 = (data: Uint8Array | string) => new Bun.CryptoHasher('sha256').update(data).digest('hex')

export async function parserOf(entry: string): Promise<string> {
  const scanner = new Bun.Transpiler({ loader: 'ts' })
  const modules = new Map<string, string>()
  const queue = [entry]
  for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
    if (modules.has(path)) continue
    const code = await Bun.file(path).text()
    modules.set(path, code)
    for (const { path: found } of scanner.scanImports(code)) {
      if (found.startsWith('.')) queue.push(join(dirname(path), found))
    }
  }
  const root = dirname(entry)
  return sha256(JSON.stringify([...modules].map(([path, code]) => [relative(root, path), code]).sort())).slice(0, 16)
}

export function planOf(
  kept: Kept | undefined,
  now: { parser: string; time: number; days: number; version: string | undefined; local: boolean },
): Plan {
  if (!kept || now.local || kept.parser !== now.parser) return 'fetch'
  if (now.time - Date.parse(kept.fetched) < now.days * DAY) return 'keep'
  return now.version !== undefined && now.version === kept.version ? 'touch' : 'fetch'
}

export async function stageKept(source: Source): Promise<number> {
  const entries = await writeStage(source)
  const version = await source.version?.(rawDir(source))
  const dated = await source.dated?.(rawDir(source))
  const kept: Kept = {
    fetched: new Date((await source.received?.(rawDir(source))) ?? Date.now()).toISOString(),
    parser: await parserOf(join(import.meta.dirname, 'sources', `${source.name}.ts`)),
    entries,
    ...(version ? { version } : {}),
    ...(dated ? { dated } : {}),
  }
  await write(listPath(source.name), kept)
  return entries
}

async function renew(source: Source, days: number, kept: Kept | undefined, parser: string): Promise<boolean> {
  const now = { parser, time: Date.now(), days, version: undefined, local: source.local ?? false }
  if (planOf(kept, now) === 'keep') {
    console.log(`${source.name}: kept, fetched ${kept?.fetched}`)
    return false
  }
  if (kept?.version !== undefined && kept.parser === parser) {
    if (planOf(kept, { ...now, version: await source.version?.() }) === 'touch') {
      await write(listPath(source.name), { ...kept, fetched: new Date().toISOString() })
      console.log(`${source.name}: kept, nothing newer than what was fetched ${kept.fetched}`)
      return false
    }
  }
  const started = performance.now()
  await mkdir(rawDir(source), { recursive: true })
  await source.fetch(rawDir(source), days)
  console.log(`fetched ${source.name} in ${since(started)}`)
  return true
}

export async function refresh(sources: readonly Source[], days: number): Promise<void> {
  const failures = new Map<Source, unknown>()
  const renewed = await Promise.all(
    sources.map(async (source) => {
      const kept = await keptOf(source.name)
      const parser = await parserOf(join(import.meta.dirname, 'sources', `${source.name}.ts`))
      try {
        return await renew(source, days, kept, parser)
      } catch (error) {
        const reason = reasonOf(error)
        if (kept?.parser === parser) {
          console.log(`::warning::${source.name} did not answer (${reason}); keeping what was fetched ${kept.fetched}`)
          return false
        }
        failures.set(source, error)
        return true
      }
    }),
  )
  for (const [at, source] of sources.entries()) {
    if (!renewed[at]) continue
    const failure = failures.get(source)
    if (failure && !SLOW.has(source.name)) throw failure
    const started = performance.now()
    const entries = await stageKept(source).catch((error: unknown) => {
      throw failure ?? error
    })
    if (failure) {
      console.log(`::warning::${source.name} did not answer (${reasonOf(failure)}); parsing the raw files kept of it`)
    }
    console.log(`staged ${source.name}: ${entries} entries in ${since(started)}`)
  }
}

async function run(...command: string[]): Promise<void> {
  const tar = Bun.spawn(command, { stdout: 'ignore', stderr: 'pipe' })
  if ((await tar.exited) !== 0) {
    throw new Error(`aninames: ${command.join(' ')} failed: ${(await new Response(tar.stderr).text()).trim()}`)
  }
}

export async function keep(target: string): Promise<number> {
  const list: Record<string, Packed> = {}
  let size = 0
  for (const source of await pick([])) {
    const kept = source.local ? undefined : await keptOf(source.name)
    if (!kept) continue
    const packed = Bun.zstdCompressSync(await Bun.file(stagePath(source.name)).bytes(), { level: LEVEL })
    await Bun.write(join(target, `${source.name}.jsonl.zst`), packed)
    list[source.name] = { ...kept, sha256: sha256(packed) }
    size += packed.byteLength
    if (SLOW.has(source.name)) {
      await run('tar', '-czf', join(target, `${source.name}.tar.gz`), '-C', rawDir(source), '.')
    }
  }
  await write(join(target, LIST), list)
  return size
}

async function asset(name: string, from: string, pace: number, sum?: string): Promise<Uint8Array | undefined> {
  let failure: unknown
  for (let attempt = 0; attempt < TRIES; attempt++) {
    if (attempt > 0) await sleep(pace * attempt ** 2)
    try {
      const res = await request(`${from}/${name}`)
      if (res.status === 404) return undefined
      if (!res.ok) throw new Error(`aninames: ${from}/${name} answered ${res.status}`)
      const data = await res.bytes()
      if (sum === undefined || sha256(data) === sum) return data
      throw new Error(`aninames: ${from}/${name} is not the file ${LIST} names`)
    } catch (error) {
      failure = error
    }
  }
  throw failure
}

async function pullSource(source: Source, packed: Packed | undefined, from: string, pace: number): Promise<void> {
  const { name } = source
  const { sha256: sum, ...kept } = packed ?? { sha256: undefined }
  const same = sum !== undefined && JSON.stringify(await keptOf(name)) === JSON.stringify(kept)
  const raw = rawDir(source)
  const bare = (await readdir(raw).catch(() => [])).length === 0
  if (sum && !same) {
    const data = await asset(`${name}.jsonl.zst`, from, pace, sum)
    if (!data) throw new Error(`aninames: ${from} has no ${name}.jsonl.zst, which ${LIST} names`)
    await mkdir(dirname(stagePath(name)), { recursive: true })
    await rm(listPath(name), { force: true })
    await Bun.write(`${stagePath(name)}.part`, Bun.zstdDecompressSync(data))
    await rename(`${stagePath(name)}.part`, stagePath(name))
  }
  if (SLOW.has(name) && (!same || bare)) {
    const tar = await asset(`${name}.tar.gz`, from, pace)
    if (tar) {
      const path = `${raw}.tar.gz`
      await rm(`${raw}.part`, { recursive: true, force: true })
      await mkdir(`${raw}.part`, { recursive: true })
      await Bun.write(path, tar)
      await run('tar', '-xzf', path, '-C', `${raw}.part`)
      await rm(raw, { recursive: true, force: true })
      await rename(`${raw}.part`, raw)
      await rm(path)
      console.log(`pull: ${name}'s raw files`)
    }
  }
  if (sum && !same) {
    await write(listPath(name), kept)
    console.log(`pull: ${name}, fetched ${packed?.fetched}`)
  }
}

export async function pull(from = LATEST, pace = PACE): Promise<void> {
  const failed: string[] = []
  const missed = (what: string) => (error: unknown) => {
    failed.push(what)
    console.log(`::warning::pull: ${what} is not taken (${reasonOf(error)})`)
    return undefined
  }
  const found = await asset(LIST, from, pace).catch(missed(LIST))
  const list = found ? (JSON.parse(new TextDecoder().decode(found)) as Record<string, Packed>) : {}
  if (!found && failed.length === 0) console.log(`pull: ${from} keeps no parsed sources`)
  await Promise.all(
    (await pick([])).map((source) => pullSource(source, list[source.name], from, pace).catch(missed(source.name))),
  )
  if (failed.length > 0 && !process.env.CI) throw new Error(`aninames: pull missed ${failed.join(', ')}; run it again`)
}
