import { mkdir, rename } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import type { Source } from './model.ts'
import { request } from './net.ts'
import { NAMES, pick } from './sources/index.ts'
import { CACHE, rawDir, stagePath, writeStage } from './stage.ts'

const LATEST = 'https://github.com/ttheme-project/aninames/releases/latest/download'

export const LIST = 'kept.json'

export const WEEK = 7

const DAY = 86_400_000

const LEVEL = 9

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

const listPath = (name: string) => join(CACHE, 'stage', `${name}.json`)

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
    fetched: new Date().toISOString(),
    parser: await parserOf(join(import.meta.dirname, 'sources', `${source.name}.ts`)),
    entries,
    ...(version ? { version } : {}),
    ...(dated ? { dated } : {}),
  }
  await write(listPath(source.name), kept)
  return entries
}

export async function refresh(sources: readonly Source[], days: number): Promise<void> {
  const seconds = (since: number) => `${((performance.now() - since) / 1000).toFixed(1)} s`
  const planned = await Promise.allSettled(
    sources.map(async (source) => {
      const started = performance.now()
      const kept = await keptOf(source.name)
      const now = {
        parser: await parserOf(join(import.meta.dirname, 'sources', `${source.name}.ts`)),
        time: Date.now(),
        days,
        version: undefined as string | undefined,
        local: source.local ?? false,
      }
      if (planOf(kept, now) === 'keep') {
        console.log(`${source.name}: kept, fetched ${kept?.fetched}`)
        return undefined
      }
      const same = kept?.parser === now.parser && kept.version !== undefined
      if (kept && same && planOf(kept, { ...now, version: await source.version?.() }) === 'touch') {
        await write(listPath(source.name), { ...kept, fetched: new Date().toISOString() })
        console.log(`${source.name}: kept, nothing newer than what was fetched ${kept.fetched}`)
        return undefined
      }
      await mkdir(rawDir(source), { recursive: true })
      await source.fetch(rawDir(source), days)
      console.log(`fetched ${source.name} in ${seconds(started)}`)
      return source
    }),
  )
  for (const result of planned) if (result.status === 'rejected') throw result.reason
  for (const result of planned) {
    if (result.status !== 'fulfilled' || !result.value) continue
    const source = result.value
    const started = performance.now()
    console.log(`staged ${source.name}: ${await stageKept(source)} entries in ${seconds(started)}`)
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

async function asset(name: string, from: string): Promise<Uint8Array | undefined> {
  const res = await request(`${from}/${name}`)
  if (res.status === 404) return undefined
  if (!res.ok) throw new Error(`aninames: ${from}/${name} answered ${res.status}`)
  return res.bytes()
}

export async function pull(from = LATEST): Promise<void> {
  const found = await asset(LIST, from)
  const list = found ? (JSON.parse(new TextDecoder().decode(found)) as Record<string, Packed>) : {}
  if (!found) console.log(`pull: ${from} keeps no parsed sources`)
  await Promise.all(
    NAMES.map(async (name) => {
      const { sha256: sum, ...kept } = list[name] ?? { sha256: undefined }
      const mine = await keptOf(name)
      const raw = join(CACHE, 'raw', name)
      const same = sum !== undefined && JSON.stringify(mine) === JSON.stringify(kept)
      if (sum && !same) {
        const packed = await asset(`${name}.jsonl.zst`, from)
        if (!packed || sha256(packed) !== sum) {
          throw new Error(`aninames: ${name}.jsonl.zst is not the file ${LIST} names; run pull again`)
        }
        await mkdir(dirname(stagePath(name)), { recursive: true })
        await Bun.write(`${stagePath(name)}.part`, Bun.zstdDecompressSync(packed))
        await rename(`${stagePath(name)}.part`, stagePath(name))
        await write(listPath(name), kept)
        console.log(`pull: ${name}, fetched ${list[name]?.fetched}`)
      }
      if (!SLOW.has(name) || same) return
      const tar = await asset(`${name}.tar.gz`, from)
      if (!tar) return
      await mkdir(raw, { recursive: true })
      const path = join(CACHE, `${name}.tar.gz`)
      await Bun.write(path, tar)
      await run('tar', '-xzf', path, '-C', raw)
      await Bun.file(path).delete()
      console.log(`pull: ${name}'s raw files`)
    }),
  )
}
