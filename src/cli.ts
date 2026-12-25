import { mkdir } from 'node:fs/promises'
import { attachDiff, why } from './attach.ts'
import { audit, checkLive } from './audit.ts'
import { writeAuthority } from './authority.ts'
import { build, DIST } from './build.ts'
import { compare } from './compare.ts'
import { evaluate } from './eval.ts'
import { chunk, DOMAIN } from './files.ts'
import { writeHan } from './han.ts'
import { pull, refresh, stageKept, WEEK } from './kept.ts'
import { LAYERS, type Layer } from './model.ts'
import { pack } from './pack.ts'
import { probe } from './probe.ts'
import { Index } from './search.ts'
import { silver } from './silver.ts'
import { pick } from './sources/index.ts'
import { rawDir } from './stage.ts'

async function main(argv: string[]): Promise<void> {
  const [verb, ...rest] = argv
  switch (verb) {
    case 'fetch':
      for (const source of await pick(rest)) {
        const started = performance.now()
        await mkdir(rawDir(source), { recursive: true })
        await source.fetch(rawDir(source), WEEK)
        console.log(`fetched ${source.name} in ${((performance.now() - started) / 1000).toFixed(1)} s`)
      }
      return
    case 'stage':
      for (const source of await pick(rest)) {
        const started = performance.now()
        const count = await stageKept(source)
        console.log(`staged ${source.name}: ${count} entries in ${((performance.now() - started) / 1000).toFixed(1)} s`)
      }
      return
    case 'pull':
      await pull(rest[0])
      return
    case 'refresh': {
      const names = rest.filter((arg) => arg !== '--all')
      await refresh(await pick(names), names.length < rest.length ? 0 : WEEK)
      return
    }
    case 'build':
      await build()
      return
    case 'pack':
      await pack(DIST)
      return
    case 'chunk':
      await chunk(DIST, rest[0] === undefined ? undefined : Number(rest[0]))
      return
    case 'authority':
      console.log(`authority: ${writeAuthority(rest[0] ?? 'authority.json')} works`)
      return
    case 'audit': {
      process.exitCode = (await audit(DIST, rest[0], rest.slice(1))) > 0 ? 1 : 0
      return
    }
    case 'contract': {
      process.exitCode = (await checkLive(rest[0] ?? `https://${DOMAIN}`)) > 0 ? 1 : 0
      return
    }
    case 'compare': {
      const failed = await compare(DIST, layersFrom(), Number(rest[0] ?? 150))
      process.exitCode = failed ? 1 : 0
      return
    }
    case 'silver':
      await silver()
      return
    case 'why':
      await why(rest)
      return
    case 'attach-diff':
      await attachDiff(rest)
      return
    case 'han':
      console.log(`han: ${await writeHan()} Han variants fold into another character`)
      return
    case 'probe':
      await probe(DIST, layersFrom(), Number(rest[0] ?? 300))
      return
    case 'search': {
      const index = new Index(DIST, layersFrom())
      for (const hit of index.search(rest.join(' '), { limit: 10 })) {
        const works = index
          .card(hit.id)
          ?.works.map((w) => index.label(w))
          .join(' · ')
        console.log(
          `${hit.score.toFixed(1).padStart(6)} ${hit.kind.padEnd(9)} ${index.label(hit.id)}  [${hit.id}] ${hit.how} "${hit.matched}"${works ? `  — ${works}` : ''}`,
        )
      }
      index.close()
      return
    }
    case 'eval': {
      const failed = await evaluate(DIST, layersFrom())
      process.exitCode = failed > 0 ? 1 : 0
      return
    }
    default:
      throw new Error(
        `aninames: unknown verb ${verb ?? '(none)'}; use pull, refresh, fetch, stage, build, pack, chunk, authority, audit, contract, search, eval, probe, compare, silver, why, attach-diff or han`,
      )
  }
}

function layersFrom(): Layer[] {
  const wanted = process.env.ANINAMES_LAYERS?.split(',').filter(Boolean)
  return (wanted ?? LAYERS).filter((layer): layer is Layer => (LAYERS as readonly string[]).includes(layer))
}

await main(process.argv.slice(2))
