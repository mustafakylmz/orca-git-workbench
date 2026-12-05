// The header's picker: each folder the Changes tab may show, with its branch, how many files it
// has changed and when it last changed, the most recent first.
import { stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import type { ChangeTarget } from '../protocol.ts'
import { run } from './exec.ts'
import { readStatus } from './changes.ts'
import { type Candidate, samePath } from './workspace.ts'

/** Changed files whose times are read per folder: enough to date it, few enough to stay cheap. */
const DATED_FILES = 50
const DESCRIBED_FOR_MS = 5_000

type Description = Pick<ChangeTarget, 'branch' | 'changes' | 'changedAt'>

/** The newest time among these; null when there is none. */
export const newest = (times: (number | null)[]): number | null =>
  times.reduce<number | null>((max, each) => (each !== null && (max === null || each > max) ? each : max), null)

async function describe(dir: string): Promise<Description> {
  try {
    // a folder left inside another checkout (a worktree removed, its folder kept) is no checkout of its own
    const top = await run('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { timeoutMs: 10_000 })
    if ((await samePath(top.trim())) !== (await samePath(dir))) return { branch: null, changes: null, changedAt: null }
    const status = await readStatus(dir)
    const paths = [...new Set(status.changes.map((change) => change.path))]
    const root = resolve(dir) + sep
    const times = await Promise.all(
      paths.slice(0, DATED_FILES).map(async (path) => {
        const file = resolve(dir, path)
        if (!file.startsWith(root)) return null
        // a deleted file has no time: the others date the folder
        return stat(file).then(
          (info) => info.mtimeMs,
          () => null
        )
      })
    )
    let changedAt = newest(times)
    if (changedAt === null && !status.unborn) {
      const out = await run('git', ['--no-optional-locks', '-C', dir, 'log', '-1', '--format=%ct'], {
        timeoutMs: 10_000
      }).catch(() => '')
      const seconds = Number.parseInt(out.trim(), 10)
      changedAt = Number.isFinite(seconds) ? seconds * 1000 : null
    }
    return { branch: status.branch, changes: paths.length, changedAt }
  } catch {
    return { branch: null, changes: null, changedAt: null }
  }
}

/** The most recently changed first; a folder Git could not read goes last. */
export function rankTargets(rows: ChangeTarget[]): ChangeTarget[] {
  return [...rows].sort(
    (a, b) =>
      (b.changedAt ?? -1) - (a.changedAt ?? -1) || a.project.localeCompare(b.project) || a.name.localeCompare(b.name)
  )
}

/**
 * What the tab shows before anything is picked: the focused worktree, else the preferred one (the
 * focused bot chat's worker's), else the most recently changed folder with uncommitted changes,
 * else the fallback (the project's own checkout).
 */
export function defaultTarget(
  rows: ChangeTarget[],
  fallback: string | null,
  preferred: string | null = null
): string | null {
  const focused = rows.find((row) => row.focused)
  if (focused) return focused.dir
  if (preferred && rows.some((row) => row.dir === preferred)) return preferred
  const changed = rows.find((row) => (row.changes ?? 0) > 0)
  return changed?.dir ?? fallback ?? rows[0]?.dir ?? null
}

/** Describes each candidate, a few at a time, remembering each folder for a few seconds. */
export function targetDescriber(read: (dir: string) => Promise<Description> = describe) {
  const memory = new Map<string, { at: number; value: Promise<Description> }>()
  const one = (dir: string) => {
    const last = memory.get(dir)
    if (last && Date.now() - last.at < DESCRIBED_FOR_MS) return last.value
    const value = read(dir)
    memory.set(dir, { at: Date.now(), value })
    return value
  }
  return async (candidates: Candidate[], fallback: string | null, preferred: string | null = null) => {
    const rows: ChangeTarget[] = []
    const queue = [...candidates]
    await Promise.all(
      Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const { dir, name, project, focused, main, worker } = next
          rows.push({ dir, name, project, focused, main, ...(worker ? { worker } : {}), ...(await one(dir)) })
        }
      })
    )
    const targets = rankTargets(rows)
    return { targets, selected: defaultTarget(targets, fallback, preferred) }
  }
}
