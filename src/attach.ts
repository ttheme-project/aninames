import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT, type Row, type Snapshot, snapshotOf } from './snapshot.ts'
import { REASONS } from './spine.ts'

interface Options {
  json: boolean
  top: number
  rest: string[]
}

interface Change {
  key: string
  group: string
  label: string
  weight: number
  before: string | null
  after: string | null
  reason: string | null
}

interface Traced {
  id: string
  kind: string | null
  label: string | null
  anchor: string | null
  reason: string | null
  trace: string[]
  with: string[]
}

const UNRECORDED = 'unrecorded'

const SHIFTS = ['gained', 'lost', 'moved'] as const

type Shift = (typeof SHIFTS)[number]

function optionsOf(args: readonly string[]): Options {
  const rest: string[] = []
  let json = false
  let top = 5
  for (let at = 0; at < args.length; at++) {
    const arg = args[at]
    if (arg === '--json') json = true
    else if (arg === '--top') top = Number(args[++at])
    else if (arg !== undefined) rest.push(arg)
  }
  if (!Number.isInteger(top) || top < 0) throw new Error('aninames: --top takes a whole number')
  return { json, top, rest }
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

const heaviest = <T extends { weight: number; key: string }>(a: T, b: T) => b.weight - a.weight || byText(a.key, b.key)

const kindOf = (key: string) => key.slice(0, key.indexOf('|'))

const idOf = (key: string) => key.slice(key.indexOf('|') + 1)

const groupOf = ([key, source]: Row) => `${source} ${kindOf(key)}`

const percent = (part: number, whole: number) => `${whole > 0 ? ((100 * part) / whole).toFixed(1) : '0.0'}%`

const count = (n: number) => Math.round(n).toLocaleString('en-US')

function named(anchor: string | null, labels: Record<string, string>): string {
  return anchor ? `${idOf(anchor)} ${labels[anchor] ?? ''}`.trim() : 'none'
}

async function aside<T>(work: () => Promise<T>): Promise<T> {
  const log = console.log
  console.log = console.error
  try {
    return await work()
  } finally {
    console.log = log
  }
}

function reasonOrder(kind: string): string[] {
  return [...(kind === 'work' ? REASONS.work : REASONS.character), UNRECORDED]
}

export async function why(args: readonly string[]): Promise<void> {
  const { json, top, rest } = optionsOf(args)
  const ids = rest.filter((arg) => arg.includes(':'))
  if (ids.length > 0) return traced(ids, json)
  const [source, kind] = rest
  const { rows } = await aside(() => snapshotOf(ROOT))
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    if ((source && row[1] !== source) || (kind && kindOf(row[0]) !== kind)) continue
    const group = groupOf(row)
    groups.set(group, [...(groups.get(group) ?? []), row])
  }
  const report = [...groups]
    .sort(([a], [b]) => byText(a, b))
    .map(([group, list]) => {
      const missed = list.filter((row) => row[4] === null)
      const weight = missed.reduce((sum, row) => sum + row[3], 0)
      const reasons = reasonOrder(group.split(' ')[1] ?? '').flatMap((reason) => {
        const these = missed.filter((row) => (row[5] ?? UNRECORDED) === reason)
        if (these.length === 0) return []
        const heavy = these
          .map(([key, , label, weight]) => ({ key, label, weight }))
          .sort(heaviest)
          .slice(0, top)
        return [{ reason, count: these.length, weight: these.reduce((sum, row) => sum + row[3], 0), top: heavy }]
      })
      return { group, total: list.length, missed: missed.length, weight, reasons }
    })
  if (json) {
    console.log(JSON.stringify({ groups: report }, null, 2))
    return
  }
  for (const { group, total, missed, weight, reasons } of report) {
    console.log(`\n${group}: ${count(missed)} of ${count(total)} reach no Bangumi entity`)
    for (const each of reasons) {
      console.log(
        `  ${each.reason.padEnd(13)} ${count(each.count).padStart(8)}  ${percent(each.count, missed).padStart(6)} of them  ${percent(each.weight, weight).padStart(6)} of their weight`,
      )
      for (const hit of each.top) console.log(`    ${count(hit.weight).padStart(9)}  ${idOf(hit.key)}  ${hit.label}`)
    }
  }
}

async function traced(ids: readonly string[], json: boolean): Promise<void> {
  const watch = ids.flatMap((id) => [`work|${id}`, `character|${id}`])
  const { rows, labels, traces, members } = await aside(() => snapshotOf(ROOT, watch))
  const found = new Map(rows.map((row) => [row[0], row]))
  const report = ids.flatMap((id): Traced[] => {
    const keys = watch.filter((key) => idOf(key) === id && found.has(key))
    if (keys.length === 0) return [{ id, kind: null, label: null, anchor: null, reason: null, trace: [], with: [] }]
    return keys.map((key) => {
      const [, , label, , anchor, reason] = found.get(key) as Row
      return {
        id,
        kind: kindOf(key),
        label,
        anchor: anchor && named(anchor, labels),
        reason,
        trace: traces[key] ?? [],
        with: members[key] ?? [],
      }
    })
  })
  if (json) {
    console.log(JSON.stringify({ entries: report }, null, 2))
    return
  }
  for (const each of report) {
    if (!each.kind) {
      console.log(`\n${each.id}: no entry of another source has this id (a Bangumi id is the spine itself)`)
      continue
    }
    const outcome = each.anchor ? `reaches ${each.anchor}` : `reaches no Bangumi entity: ${each.reason ?? UNRECORDED}`
    console.log(`\n${each.id} (${each.kind}) ${each.label}: ${outcome}`)
    for (const line of each.trace) console.log(`  ${line}`)
    if (each.with.length > 0) {
      const shown = each.with.slice(0, 20).map(idOf).join(' ')
      console.log(`  with ${each.with.length} entries: ${shown}${each.with.length > 20 ? ' …' : ''}`)
    }
  }
}

function run(command: string[]): void {
  const done = Bun.spawnSync(command, { cwd: ROOT, stdout: 'ignore', stderr: 'pipe' })
  if (done.exitCode !== 0) throw new Error(`aninames: ${command.join(' ')} failed: ${done.stderr.toString().trim()}`)
}

async function snapshotIn(tree: string, out: string): Promise<Snapshot> {
  const child = Bun.spawn([process.execPath, join(ROOT, 'src', 'snapshot.ts'), tree, out], {
    cwd: ROOT,
    stdout: 'ignore',
    stderr: 'inherit',
  })
  if ((await child.exited) !== 0) throw new Error(`aninames: linking the tree at ${tree} failed`)
  return (await Bun.file(out).json()) as Snapshot
}

function changesOf(before: Snapshot, after: Snapshot): Map<Shift, Change[]> {
  const old = new Map(before.rows.map((row) => [row[0], row]))
  const now = new Map(after.rows.map((row) => [row[0], row]))
  const out = new Map<Shift, Change[]>(SHIFTS.map((kind) => [kind, []]))
  for (const key of new Set([...old.keys(), ...now.keys()])) {
    const a = old.get(key)
    const b = now.get(key)
    const from = a?.[4] ?? null
    const to = b?.[4] ?? null
    if (from === to) continue
    const row = (b ?? a) as Row
    const change = from === null ? 'gained' : to === null ? 'lost' : 'moved'
    const reason = change === 'gained' ? (a?.[5] ?? null) : change === 'lost' ? (b?.[5] ?? null) : null
    out.get(change)?.push({ key, group: groupOf(row), label: row[2], weight: row[3], before: from, after: to, reason })
  }
  for (const list of out.values()) list.sort(heaviest)
  return out
}

export async function attachDiff(args: readonly string[]): Promise<void> {
  const { json, top, rest } = optionsOf(args)
  const rev = rest[0] ?? 'HEAD'
  const dir = await mkdtemp(join(tmpdir(), 'aninames-'))
  try {
    const tree = join(dir, 'tree')
    await mkdir(tree)
    run(['git', 'archive', '--format=tar', '-o', join(dir, 'tree.tar'), rev, 'src', 'data', 'authority'])
    run(['tar', '-xf', join(dir, 'tree.tar'), '-C', tree])
    await symlink(join(ROOT, '.cache'), join(tree, '.cache'))
    await symlink(join(ROOT, 'node_modules'), join(tree, 'node_modules'))
    const before = await snapshotIn(tree, join(dir, 'before.json'))
    const after = await snapshotIn(ROOT, join(dir, 'after.json'))
    report(rev, changesOf(before, after), { ...before.labels, ...after.labels }, json, top)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function report(
  rev: string,
  changes: Map<Shift, Change[]>,
  labels: Record<string, string>,
  json: boolean,
  top: number,
): void {
  const groups = new Map<string, Record<Shift, number>>()
  for (const [kind, list] of changes) {
    for (const change of list) {
      const counts = groups.get(change.group) ?? { gained: 0, lost: 0, moved: 0 }
      counts[kind]++
      groups.set(change.group, counts)
    }
  }
  const summary = [...groups].sort(([a], [b]) => byText(a, b)).map(([group, counts]) => ({ group, ...counts }))
  if (json) {
    console.log(
      JSON.stringify({ from: rev, to: 'working tree', groups: summary, changes: Object.fromEntries(changes) }),
    )
    return
  }
  console.log(`attach-diff: ${rev} → working tree`)
  if (summary.length === 0) {
    console.log('  every entry reaches the same Bangumi entity')
    return
  }
  for (const { group, gained, lost, moved } of summary) {
    console.log(
      `  ${group.padEnd(22)} ${count(gained).padStart(7)} gained ${count(lost).padStart(7)} lost ${count(moved).padStart(7)} moved`,
    )
  }
  for (const { group } of summary) {
    for (const kind of SHIFTS) {
      const list = changes.get(kind)?.filter((change) => change.group === group) ?? []
      if (list.length === 0) continue
      console.log(`\n${group} ${kind} (${count(list.length)})`)
      for (const change of list.slice(0, top)) {
        const why = change.reason ? `  [${kind === 'gained' ? 'was' : 'now'} ${change.reason}]` : ''
        console.log(
          `  ${count(change.weight).padStart(9)}  ${idOf(change.key)} ${change.label}: ${named(change.before, labels)} → ${named(change.after, labels)}${why}`,
        )
      }
    }
  }
}
