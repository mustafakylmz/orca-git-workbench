// The workspace's working tree, as Orca's Source Control panel shows it: `git status` grouped into
// conflicts, staged, unstaged and untracked, each file's diff, and the writes that panel offers.
// Every path the panel sends must be one `git status` lists in the folder the worker resolved.
import { rm } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import type { ChangeAction, ChangeArea, WorkingChange, WorkingTree } from '../protocol.ts'
import { gitReason, run } from './exec.ts'

/** More rows than a panel can show: a build folder nobody ignored would list thousands. */
export const MAX_CHANGES = 2_000
/** A diff longer than this is cut: the panel draws every line. */
export const MAX_DIFF_LINES = 4_000

export type Status = Omit<WorkingTree, 'status' | 'dir' | 'botProject' | 'pushRemote' | 'checkedAt'>

/**
 * Reads `git status --porcelain=v2 -z --branch`. Records end in NUL, so a path keeps its spaces
 * and needs no unquoting; a rename's record is followed by the path it came from.
 */
export function parseStatus(out: string, max = MAX_CHANGES): Status {
  const status: Status = {
    branch: null,
    head: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    unborn: false,
    changes: [],
    truncated: false
  }
  const records = out.split('\0')
  const push = (change: WorkingChange) => {
    if (status.changes.length >= max) status.truncated = true
    else status.changes.push(change)
  }
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!
    if (!record) continue
    if (record.startsWith('# ')) {
      const [, key, ...rest] = record.split(' ')
      const value = rest.join(' ')
      if (key === 'branch.oid') {
        status.unborn = value === '(initial)'
        status.head = status.unborn ? null : value.slice(0, 7)
      } else if (key === 'branch.head') status.branch = value === '(detached)' ? null : value
      else if (key === 'branch.upstream') status.upstream = value
      else if (key === 'branch.ab') {
        const [ahead, behind] = rest
        status.ahead = Math.abs(Number.parseInt(ahead ?? '0', 10)) || 0
        status.behind = Math.abs(Number.parseInt(behind ?? '0', 10)) || 0
      }
      continue
    }
    const kind = record[0]
    if (kind === '?') {
      push({ area: 'untracked', path: record.slice(2), from: null, status: '?' })
      continue
    }
    if (kind !== '1' && kind !== '2' && kind !== 'u') continue
    // fields before the path: `1 XY sub mH mI mW hH hI`, `2` adds a score, `u` has three stages
    const fields = kind === '1' ? 8 : kind === '2' ? 9 : 10
    const parts = record.split(' ')
    const path = parts.slice(fields).join(' ')
    const xy = parts[1] ?? '..'
    if (kind === 'u') {
      push({ area: 'conflict', path, from: null, status: 'U' })
      continue
    }
    const from = kind === '2' ? (records[++i] ?? null) : null
    const [index, worktree] = [xy[0] ?? '.', xy[1] ?? '.']
    if (index !== '.') push({ area: 'staged', path, from, status: index })
    if (worktree !== '.') push({ area: 'unstaged', path, from: null, status: worktree })
  }
  return status
}

/** What a diff shows: the hunks, without the `diff --git` and `index` lines above the first one. */
export function hunksOf(out: string, maxLines = MAX_DIFF_LINES): { patch: string | null; truncated: boolean } {
  const lines = out.replace(/\r?\n$/, '').split(/\r?\n/)
  const first = lines.findIndex((line) => line.startsWith('@@'))
  if (first < 0) {
    // a binary file has no hunk, only "Binary files ... differ"; a mode change has neither
    return { patch: lines.some((line) => /^Binary files /.test(line)) ? null : '', truncated: false }
  }
  const hunks = lines.slice(first)
  return { patch: hunks.slice(0, maxLines).join('\n'), truncated: hunks.length > maxLines }
}

/** Git through exec.ts: pathspecs are literal, so a file named `*` or `:x` is only that file. */
function git(
  dir: string,
  args: string[],
  options: { input?: string; timeoutMs?: number; okExitCodes?: number[] } = {}
) {
  return run('git', ['--no-optional-locks', '--literal-pathspecs', '-C', dir, ...args], {
    timeoutMs: 60_000,
    reason: gitReason,
    ...options
  })
}

const config = (dir: string, key: string) =>
  git(dir, ['config', '--get', key], { timeoutMs: 5_000 }).then(
    (out) => out.trim() || null,
    () => null
  )

export async function readStatus(dir: string): Promise<Status> {
  const out = await git(dir, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all'], {
    timeoutMs: 20_000
  })
  return parseStatus(out)
}

/**
 * Where a branch's commits go: its push remote, else its own remote and the branch it merges, else
 * (no upstream yet) the repository's push default, `origin` or its only remote, under the same name.
 */
export async function pushTarget(
  dir: string,
  branch: string
): Promise<{ remote: string; ref: string; setUpstream: boolean } | null> {
  const own = `refs/heads/${branch}`
  const pushRemote = await config(dir, `branch.${branch}.pushRemote`)
  if (pushRemote) return { remote: pushRemote, ref: own, setUpstream: false }
  const [remote, merge] = await Promise.all([
    config(dir, `branch.${branch}.remote`),
    config(dir, `branch.${branch}.merge`)
  ])
  if (remote && remote !== '.' && merge) return { remote, ref: merge, setUpstream: false }
  const fallback = await config(dir, 'remote.pushDefault')
  if (fallback) return { remote: fallback, ref: own, setUpstream: true }
  const remotes = (await git(dir, ['remote'], { timeoutMs: 5_000 }).catch(() => ''))
    .split(/\r?\n/)
    .map((name) => name.trim())
    .filter(Boolean)
  const chosen = remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0]! : null
  return chosen ? { remote: chosen, ref: own, setUpstream: true } : null
}

/** One write at a time per folder: two clicks must not race for Git's index lock. */
const queues = new Map<string, Promise<unknown>>()
function inTurn<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(dir) ?? Promise.resolve()).catch(() => undefined).then(work)
  queues.set(dir, next)
  const done = () => {
    if (queues.get(dir) === next) queues.delete(dir)
  }
  next.then(done, done)
  return next
}

/** The listed rows a request names, in the areas it may act on; a path `git status` does not list is refused. */
function listed(changes: WorkingChange[], paths: string[], areas: ChangeArea[]): WorkingChange[] {
  if (paths.length === 0) throw new Error('No file was named.')
  return paths.map((path) => {
    const row = changes.find((change) => change.path === path && areas.includes(change.area))
    if (!row) throw new Error(`${path} has no such change any more.`)
    return row
  })
}

const pathspecs = (paths: string[]) => paths.join('\0') + '\0'
const fromFile = ['--pathspec-from-file=-', '--pathspec-file-nul']

const files = (count: number) => (count === 1 ? '1 file' : `${count} files`)

/** Runs one of the panel's writes in `dir`, the folder the worker resolved for the workspace. */
export function runChangeAction(dir: string, action: ChangeAction): Promise<string> {
  return inTurn(dir, async () => {
    const status = await readStatus(dir)
    switch (action.kind) {
      case 'stage': {
        const rows = listed(status.changes, action.paths, ['conflict', 'unstaged', 'untracked'])
        await git(dir, ['add', '--all', ...fromFile], { input: pathspecs(rows.map((row) => row.path)) })
        return `Staged ${files(rows.length)}`
      }
      case 'unstage': {
        const rows = listed(status.changes, action.paths, ['staged'])
        // a rename staged is two paths in the index: unstaging it puts back both
        const paths = [...new Set(rows.flatMap((row) => (row.from ? [row.path, row.from] : [row.path])))]
        const args = status.unborn ? ['rm', '--cached', '-r', '-q', ...fromFile] : ['restore', '--staged', ...fromFile]
        await git(dir, args, { input: pathspecs(paths) })
        return `Unstaged ${files(rows.length)}`
      }
      case 'discard': {
        const rows = listed(status.changes, action.paths, ['unstaged', 'untracked'])
        const tracked = rows.filter((row) => row.area === 'unstaged').map((row) => row.path)
        // restores the staged version where there is one: what is staged stays
        if (tracked.length > 0) await git(dir, ['restore', '--worktree', ...fromFile], { input: pathspecs(tracked) })
        for (const row of rows.filter((each) => each.area === 'untracked')) {
          const file = resolve(dir, row.path)
          if (!file.startsWith(resolve(dir) + sep)) throw new Error(`${row.path} is outside the workspace.`)
          await rm(file, { force: true })
        }
        return `Discarded ${files(rows.length)}`
      }
      case 'commit': {
        const message = action.message.trim()
        if (!message) throw new Error('Write a commit message first.')
        if (status.changes.some((change) => change.area === 'conflict'))
          throw new Error('Resolve the merge conflicts and stage them first.')
        if (!status.changes.some((change) => change.area === 'staged')) throw new Error('Nothing is staged to commit.')
        await git(dir, ['commit', '--file=-'], { input: message, timeoutMs: 120_000 })
        const head = await git(dir, ['rev-parse', '--short', 'HEAD'], { timeoutMs: 5_000 }).catch(() => '')
        return head.trim() ? `Committed ${head.trim()}` : 'Committed'
      }
      case 'push': {
        if (!status.branch) throw new Error('HEAD is detached: check out a branch to push it.')
        const target = await pushTarget(dir, status.branch)
        if (!target) throw new Error('This repository has no remote to push to.')
        // an explicit refspec without `+`: never a force push, whatever the remote's push config says
        const args = ['push', ...(target.setUpstream ? ['--set-upstream'] : []), target.remote]
        args.push(`refs/heads/${status.branch}:${target.ref}`)
        await git(dir, args, { timeoutMs: 120_000 })
        return target.setUpstream
          ? `Published ${status.branch} to ${target.remote}`
          : `Pushed ${status.branch} to ${target.remote}`
      }
      case 'pull': {
        if (!status.branch) throw new Error('HEAD is detached: check out a branch to pull.')
        if (!status.upstream) throw new Error(`${status.branch} has no upstream branch to pull from.`)
        // only a fast-forward: a merge or rebase with conflicts belongs in the editor, not a click
        await git(dir, ['pull', '--ff-only', '--no-rebase'], { timeoutMs: 120_000 })
        return `Pulled ${status.upstream}`
      }
      case 'fetch':
        await git(dir, ['fetch', '--quiet'], { timeoutMs: 120_000 })
        return 'Fetched'
    }
  })
}

/** One change's diff: staged against HEAD, unstaged against the index, untracked against nothing. */
export async function diffOf(
  dir: string,
  area: ChangeArea,
  path: string
): Promise<{ patch: string | null; truncated: boolean }> {
  const [row] = listed((await readStatus(dir)).changes, [path], [area])
  const base = ['diff', '--no-color', '--no-ext-diff']
  const out =
    area === 'untracked'
      ? await git(dir, [...base, '--no-index', '--', '/dev/null', row!.path], { okExitCodes: [1] })
      : area === 'staged'
        ? await git(dir, [...base, '--cached', '-M', '--', ...(row!.from ? [row!.from] : []), row!.path])
        : await git(dir, [...base, '--', row!.path])
  return hunksOf(out)
}

/** What the panel shows of a folder, with where a branch without upstream would be published. */
export async function workingTree(dir: string, botProject: string | null): Promise<WorkingTree> {
  const status = await readStatus(dir)
  const target = status.branch && !status.upstream ? await pushTarget(dir, status.branch) : null
  return { status: 'ready', dir, botProject, pushRemote: target?.remote ?? null, checkedAt: Date.now(), ...status }
}
