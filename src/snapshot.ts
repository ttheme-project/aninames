import { join } from 'node:path'
import type { Entry } from './model.ts'
import type { Reason } from './spine.ts'

export type Row = [
  key: string,
  source: string,
  label: string,
  weight: number,
  anchor: string | null,
  reason: Reason | null,
]

export interface Snapshot {
  rows: Row[]
  labels: Record<string, string>
  traces: Record<string, string[]>
  members: Record<string, string[]>
}

export const ROOT = join(import.meta.dirname, '..')

function labelOf(entry: Entry): string {
  return (entry.names.find((name) => name.lang === 'ja') ?? entry.names[0])?.text ?? entry.id
}

export async function snapshotOf(tree: string, watch: readonly string[] = []): Promise<Snapshot> {
  const { readAll } = (await import(join(tree, 'src', 'build.ts'))) as typeof import('./build.ts')
  const counts = (await import(join(tree, 'src', 'copyrights.ts'))) as typeof import('./copyrights.ts')
  const spine = (await import(join(tree, 'src', 'spine.ts'))) as typeof import('./spine.ts')
  const { node } = (await import(join(tree, 'src', 'union.ts'))) as typeof import('./union.ts')
  const { all } = await readAll()
  const trace = typeof spine.Trace === 'function' ? new spine.Trace(watch) : undefined
  const drawn = await counts.readCopyrights()
  const copyrights = typeof counts.renamed === 'function' ? counts.renamed(drawn, all) : drawn
  const { union } = spine.link(all, false, copyrights, trace)
  const rows: Row[] = []
  const seen = new Set<string>()
  const spineEntries = new Map<string, Entry>()
  for (const { source, entry } of all) {
    if (entry.attach || !entry.kind) continue
    const key = node(entry.kind, entry.id)
    if (source === spine.BANGUMI) {
      spineEntries.set(key, entry)
      continue
    }
    if (seen.has(key)) continue
    seen.add(key)
    const anchor = union.anchorOf(key) ?? null
    const reason = anchor ? null : (trace?.reasons.get(union.find(key)) ?? null)
    rows.push([key, source, labelOf(entry), entry.rank ?? 0, anchor, reason])
  }
  const labels: Record<string, string> = {}
  for (const [, , , , anchor] of rows) {
    const entry = anchor ? spineEntries.get(anchor) : undefined
    if (anchor && entry) labels[anchor] = labelOf(entry)
  }
  const traces: Record<string, string[]> = {}
  const members: Record<string, string[]> = {}
  const asked = new Map<string, string[]>()
  for (const key of watch) {
    if (!union.has(key)) continue
    const root = union.find(key)
    asked.set(root, [...(asked.get(root) ?? []), key])
    const first = trace?.roots.get(key)
    traces[key] = (first && trace?.details.get(first)) || []
    members[key] = []
  }
  for (const [key] of rows) {
    for (const each of asked.get(union.find(key)) ?? []) if (each !== key) members[each]?.push(key)
  }
  return { rows, labels, traces, members }
}

if (import.meta.main) {
  const [tree, out] = process.argv.slice(2)
  if (!tree || !out) throw new Error('aninames: snapshot takes a source tree and a file to write')
  await Bun.write(out, JSON.stringify(await snapshotOf(tree)))
}
