// The workspace's working tree, as Orca's Source Control panel shows it: `git status` grouped into
// conflicts, staged, unstaged and untracked, each file's diff, and the writes that panel offers.
// Every path the panel sends must be one `git status` lists in the folder the worker resolved.
import { t } from '../i18n.ts'
import { readFile, rm, stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import type {
  ChangeAction,
  ChangeArea,
  DiffPage,
  LineCounts,
  LocalBranch,
  StashEntry,
  SwitchOutcome,
  WorkingChange,
  WorkingTree
} from '../protocol.ts'
import { gitReason, run } from './exec.ts'
import { countLines, diffCache, pageOf, parseNumstat } from './stats.ts'

/** More rows than a panel can show: a build folder nobody ignored would list thousands. */
export const MAX_CHANGES = 2_000
/** Untracked files whose lines are counted: each is read from disk. */
export const COUNTED_UNTRACKED = 300
/** A diff Git may print in full before it is paged: far more than any file a person reviews. */
export const DIFF_BUFFER = 256 * 1024 * 1024

export type Status = Omit<WorkingTree, 'status' | 'dir' | 'project' | 'pushRemote' | 'stashes' | 'checkedAt'>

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
    // a checkout added as an embedded repository (a gitlink, `S...`): another worktree or repository staged whole
    const embedded = index === 'A' && (parts[2] ?? '').startsWith('S')
    if (index !== '.')
      push({
        area: 'staged',
        path,
        from,
        status: index,
        ...(embedded ? { nested: { kind: 'repo' as const, files: null } } : {})
      })
    if (worktree !== '.') push({ area: 'unstaged', path, from: null, status: worktree })
  }
  return status
}

/** Git through exec.ts: pathspecs are literal, so a file named `*` or `:x` is only that file. */
function git(
  dir: string,
  args: string[],
  options: { input?: string; timeoutMs?: number; okExitCodes?: number[]; maxBuffer?: number } = {}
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
export function inTurn<T>(dir: string, work: () => Promise<T>): Promise<T> {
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
  if (paths.length === 0) throw new Error(t('git.noFile'))
  return paths.map((path) => {
    const row = changes.find((change) => change.path === path && areas.includes(change.area))
    if (!row) throw new Error(t('git.noSuchChange', path))
    return row
  })
}

const pathspecs = (paths: string[]) => paths.join('\0') + '\0'
const fromFile = ['--pathspec-from-file=-', '--pathspec-file-nul']

/** Runs one of the panel's writes in `dir`, the folder the worker resolved for the workspace. */
export function runChangeAction(dir: string, action: ChangeAction): Promise<string> {
  return inTurn(dir, async () => {
    const status = await readStatus(dir)
    switch (action.kind) {
      case 'stage': {
        const rows = listed(status.changes, action.paths, ['conflict', 'unstaged', 'untracked'])
        // another checkout inside this one would be recorded as an embedded repository: only on purpose
        const nested = rows.find((row) => row.area === 'untracked' && isFolderRow(row.path))
        if (nested && !action.nested) throw new Error(t('git.nestedStage', nested.path))
        await git(dir, ['add', '--all', ...fromFile], { input: pathspecs(rows.map((row) => row.path)) })
        return t('git.staged', rows.length)
      }
      case 'unstage': {
        const rows = listed(status.changes, action.paths, ['staged'])
        // a rename staged is two paths in the index: unstaging it puts back both
        const paths = [...new Set(rows.flatMap((row) => (row.from ? [row.path, row.from] : [row.path])))]
        const args = status.unborn ? ['rm', '--cached', '-r', '-q', ...fromFile] : ['restore', '--staged', ...fromFile]
        await git(dir, args, { input: pathspecs(paths) })
        return t('git.unstaged', rows.length)
      }
      case 'discard': {
        const rows = listed(status.changes, action.paths, ['unstaged', 'untracked'])
        const tracked = rows.filter((row) => row.area === 'unstaged').map((row) => row.path)
        // restores the staged version where there is one: what is staged stays
        if (tracked.length > 0) await git(dir, ['restore', '--worktree', ...fromFile], { input: pathspecs(tracked) })
        const nested = rows.find((row) => row.area === 'untracked' && isFolderRow(row.path))
        // a nested worktree or repository is someone's whole checkout: the panel never deletes it
        if (nested) throw new Error(t('git.nestedDiscard', nested.path))
        for (const row of rows.filter((each) => each.area === 'untracked')) {
          const file = resolve(dir, row.path)
          if (!file.startsWith(resolve(dir) + sep)) throw new Error(t('git.outside', row.path))
          await rm(file, { force: true })
        }
        return t('git.discarded', rows.length)
      }
      case 'commit': {
        const message = action.message.trim()
        if (!message && !action.amend) throw new Error(t('git.writeMessage'))
        if (status.changes.some((change) => change.area === 'conflict')) throw new Error(t('git.resolveFirst'))
        const staged = status.changes.some((change) => change.area === 'staged')
        if (!staged && !action.amend) throw new Error(t('git.nothingStaged'))
        if (action.amend) {
          if (status.unborn) throw new Error(t('git.nothingToAmend'))
          // a pushed commit amended could only go back with a force push, which this panel never does
          if (await onARemote(dir, 'HEAD')) throw new Error(t('git.amendPushed'))
        }
        const args = ['commit', ...(action.amend ? ['--amend'] : [])]
        args.push(...(message ? ['--file=-'] : ['--no-edit']))
        await git(dir, args, { ...(message ? { input: message } : {}), timeoutMs: 120_000 })
        const head = (await git(dir, ['rev-parse', '--short', 'HEAD'], { timeoutMs: 5_000 }).catch(() => '')).trim()
        const done = action.amend ? t('git.amended', head) : head ? t('git.committedAs', head) : t('git.committed')
        if (!action.push) return done
        const pushed = await push(dir, await readStatus(dir))
        return `${done} ${pushed}`
      }
      case 'push':
        return push(dir, status)
      case 'pull': {
        if (!status.branch) throw new Error(t('git.detachedPull'))
        if (!status.upstream) throw new Error(t('git.noUpstream', status.branch))
        // only a fast-forward: a merge or rebase with conflicts belongs in the editor, not a click
        await git(dir, ['pull', '--ff-only', '--no-rebase'], { timeoutMs: 120_000 })
        return t('git.pulled', status.upstream)
      }
      case 'sync': {
        if (!status.branch) throw new Error(t('git.detachedPush'))
        // a branch without upstream has nothing to pull: syncing it publishes it
        if (!status.upstream) return push(dir, status)
        await git(dir, ['pull', '--ff-only', '--no-rebase'], { timeoutMs: 120_000 })
        const after = await readStatus(dir)
        if (after.ahead === 0) return t('git.pulled', status.upstream)
        await push(dir, after)
        return t('git.synced', status.upstream)
      }
      case 'fetch':
        await git(dir, ['fetch', '--quiet'], { timeoutMs: 120_000 })
        return t('git.fetched')
      case 'stash': {
        if (status.changes.length === 0) throw new Error(t('git.nothingToStash'))
        const message = action.message.trim() || t('git.stashDefault', status.branch ?? status.head ?? 'HEAD')
        // no pathspec here, and `--literal-pathspecs` would make Git leave the untracked files behind
        await run(
          'git',
          ['--no-optional-locks', '-C', dir, 'stash', 'push', '--include-untracked', '--message', message],
          {
            timeoutMs: 60_000,
            reason: gitReason
          }
        )
        return t('git.stashed', status.changes.length)
      }
      case 'stashPop':
      case 'stashDrop': {
        // the stash list is the repository's, shared by every worktree: an entry is named by its commit, never its place
        const entry = (await listStashes(dir)).find((each) => each.oid === action.oid)
        if (!entry) throw new Error(t('git.noSuchStash'))
        await git(dir, ['stash', action.kind === 'stashPop' ? 'pop' : 'drop', entry.ref])
        return action.kind === 'stashPop' ? t('git.stashApplied') : t('git.stashDropped')
      }
      case 'createBranch': {
        const name = await branchName(dir, action.name)
        await git(dir, ['switch', '--create', name])
        return t('git.branchCreated', name)
      }
    }
  })
}

/**
 * Takes the last commit back: its changes return as staged changes and its message is answered, for
 * the commit box. Refused once the commit is on a remote (undoing it would need a force push), for a
 * merge commit and for the repository's first commit.
 */
export function undoCommit(dir: string): Promise<{ message: string; draft: string }> {
  return inTurn(dir, async () => {
    const status = await readStatus(dir)
    if (status.unborn) throw new Error(t('git.nothingToUndo'))
    if (status.changes.some((change) => change.area === 'conflict')) throw new Error(t('git.resolveFirst'))
    const parents = (await git(dir, ['rev-list', '--parents', '--max-count=1', 'HEAD'], { timeoutMs: 5_000 }))
      .trim()
      .split(' ')
    if (parents.length < 2) throw new Error(t('git.undoFirstCommit'))
    if (parents.length > 2) throw new Error(t('git.undoMergeCommit'))
    if (await onARemote(dir, 'HEAD')) throw new Error(t('git.undoPushed'))
    const draft = (await git(dir, ['log', '--max-count=1', '--format=%B', 'HEAD'], { timeoutMs: 5_000 })).trim()
    const head = (await git(dir, ['rev-parse', '--short', 'HEAD'], { timeoutMs: 5_000 })).trim()
    // --soft keeps the index and the files as they are: only the branch steps back one commit
    await git(dir, ['reset', '--soft', 'HEAD~1'])
    return { message: t('git.commitUndone', head), draft }
  })
}

/** What Git's refusal to switch says: the files local changes would lose, or the worktree that has the branch. */
export function switchRefusal(stderr: string): { files: string[] } | { worktree: string } | null {
  const used = /is already (?:used by worktree|checked out) at '([^']+)'/.exec(stderr)
  if (used) return { worktree: used[1]! }
  if (!/would be overwritten by (?:checkout|switch)/.test(stderr)) return null
  const files: string[] = []
  let listing = false
  for (const line of stderr.split(/\r?\n/)) {
    if (/would be overwritten by/.test(line)) listing = true
    else if (listing && /^\t/.test(line)) files.push(line.trim())
    else listing = false
  }
  return { files }
}

const sameDir = (a: string, b: string) => {
  const norm = (dir: string) => resolve(dir).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b)
}

/**
 * Switches `dir` to the local branch `name`. Never forced: when Git refuses because the changes
 * would be overwritten, nothing moves and the outcome says so; with `stash` they are stashed first
 * (untracked files too), and put back if the switch still fails, so no work is ever lost.
 */
export function switchBranch(dir: string, name: string, stash = false): Promise<SwitchOutcome> {
  return inTurn(dir, async () => {
    const branch = (await listBranches(dir)).find((each) => each.name === name)
    if (!branch) throw new Error(t('git.noSuchBranch', name))
    if (branch.current) return { status: 'current' }
    if (branch.checkedOutAt && !sameDir(branch.checkedOutAt, dir))
      return { status: 'elsewhere', dir: branch.checkedOutAt }
    const status = await readStatus(dir)
    if (status.changes.some((change) => change.area === 'conflict')) throw new Error(t('git.resolveFirst'))
    const from = status.branch ?? status.head ?? 'HEAD'
    let stashed: string | null = null
    if (stash && status.changes.length > 0) {
      // without `--literal-pathspecs`, which would make Git leave the untracked files behind
      const message = t('git.stashBeforeSwitch', from, name)
      await run(
        'git',
        ['--no-optional-locks', '-C', dir, 'stash', 'push', '--include-untracked', '--message', message],
        {
          timeoutMs: 60_000,
          reason: gitReason
        }
      )
      stashed = (await git(dir, ['rev-parse', '--verify', '--quiet', 'refs/stash'], { timeoutMs: 5_000 })).trim()
    }
    let stderr = ''
    try {
      // Git's own words in English, so the refusal can be read; what the panel shows is translated
      await run('git', ['--no-optional-locks', '-C', dir, 'switch', '--no-guess', name], {
        timeoutMs: 60_000,
        env: { LC_ALL: 'C', LANGUAGE: 'C' },
        reason: (text) => {
          stderr = text
          return gitReason(text)
        }
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      // the switch moved nothing: the stash goes back where it came from, or stays listed if it cannot
      if (stashed && !(await restoreStash(dir, stashed)))
        throw new Error(`${t('git.switchFailed', name, reason)} ${t('git.stashKept')}`)
      const refusal = switchRefusal(stderr)
      if (refusal && 'worktree' in refusal) return { status: 'elsewhere', dir: refusal.worktree }
      if (refusal && !stashed) {
        const files =
          refusal.files.length > 0 ? refusal.files : [...new Set(status.changes.map((change) => change.path))]
        return { status: 'blocked', files }
      }
      throw new Error(t('git.switchFailed', name, reason))
    }
    return {
      status: 'switched',
      message: stashed ? t('git.switchedStashed', name, from) : t('git.switched', name)
    }
  })
}

/** Pops the stash entry with this commit, with its staged state when Git can; whether it went back. */
async function restoreStash(dir: string, oid: string): Promise<boolean> {
  const entry = (await listStashes(dir)).find((each) => each.oid === oid)
  if (!entry) return false
  for (const args of [
    ['stash', 'pop', '--index', entry.ref],
    ['stash', 'pop', entry.ref]
  ]) {
    if (
      await git(dir, args).then(
        () => true,
        () => false
      )
    )
      return true
  }
  return false
}

/** Pushes the branch where it belongs; a new branch is published with its upstream, nothing is ever forced. */
async function push(dir: string, status: Status): Promise<string> {
  if (!status.branch) throw new Error(t('git.detachedPush'))
  const target = await pushTarget(dir, status.branch)
  if (!target) throw new Error(t('git.noPushRemote'))
  // an explicit refspec without `+`: never a force push, whatever the remote's push config says
  const args = ['push', ...(target.setUpstream ? ['--set-upstream'] : []), target.remote]
  args.push(`refs/heads/${status.branch}:${target.ref}`)
  await git(dir, args, { timeoutMs: 120_000 })
  return target.setUpstream
    ? t('git.published', status.branch, target.remote)
    : t('git.pushed', status.branch, target.remote)
}

/** Whether any remote-tracking branch holds the commit, as the last fetch saw it. */
export async function onARemote(dir: string, rev: string): Promise<boolean> {
  const out = await git(dir, ['branch', '--remotes', '--contains', rev, '--format=%(refname)'], { timeoutMs: 15_000 })
  return out.trim() !== ''
}

/** A new branch's name as Git would take it; one that already exists or reads as an option is refused. */
export async function branchName(dir: string, raw: string): Promise<string> {
  const name = raw.trim()
  if (!name || name.startsWith('-')) throw new Error(t('git.badBranchName', name))
  const valid = await git(dir, ['check-ref-format', '--branch', name], { timeoutMs: 5_000 }).then(
    (out) => out.trim(),
    () => null
  )
  if (!valid) throw new Error(t('git.badBranchName', name))
  if ((await listBranches(dir)).some((branch) => branch.name === valid)) throw new Error(t('git.branchExists', valid))
  return valid
}

/** The repository's local branches, the newest commit first, with whether a worktree has one checked out. */
export async function listBranches(dir: string): Promise<LocalBranch[]> {
  const out = await git(
    dir,
    ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)%1f%(HEAD)%1f%(worktreepath)', 'refs/heads/'],
    { timeoutMs: 10_000 }
  )
  return parseBranches(out)
}

export function parseBranches(out: string): LocalBranch[] {
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [name = '', head = '', worktree = ''] = line.split('\x1f')
      return { name, current: head === '*', checkedOutAt: worktree || null }
    })
    .filter((branch) => branch.name)
}

/** The repository's stashes: every worktree shares them. */
export async function listStashes(dir: string): Promise<(StashEntry & { ref: string })[]> {
  const out = await git(dir, ['stash', 'list', '-z', '--format=%H%x1f%gd%x1f%gs%x1f%cI'], { timeoutMs: 10_000 })
  return parseStashes(out)
}

export function parseStashes(out: string): (StashEntry & { ref: string })[] {
  return out
    .split('\0')
    .map((record) => record.replace(/^\r?\n/, ''))
    .filter((record) => record.includes('\x1f'))
    .map((record) => {
      const [oid = '', ref = '', subject = '', date = ''] = record.split('\x1f')
      // `On <branch>: <message>` or `WIP on <branch>: <commit>`
      const on = /^(?:WIP on|On) ([^:]+): ?(.*)$/.exec(subject)
      return { oid, ref, branch: on ? on[1]! : null, message: on ? on[2]! : subject, date }
    })
}

const diffs = diffCache()

/** One page of a change's diff: staged against HEAD, unstaged against the index, untracked against nothing. */
export async function diffOf(dir: string, area: ChangeArea, path: string, offset = 0): Promise<DiffPage> {
  const [row] = listed((await readStatus(dir)).changes, [path], [area])
  const base = ['diff', '--no-color', '--no-ext-diff']
  const options = { maxBuffer: DIFF_BUFFER }
  const out = await diffs(`${dir}|${area}|${path}`, offset, () =>
    area === 'untracked'
      ? git(dir, [...base, '--no-index', '--', '/dev/null', row!.path], { ...options, okExitCodes: [1] })
      : area === 'staged'
        ? git(dir, [...base, '--cached', '-M', '--', ...(row!.from ? [row!.from] : []), row!.path], options)
        : git(dir, [...base, '--', row!.path], options)
  )
  return pageOf(out, offset)
}

/** Each change's added and removed lines: staged against HEAD, unstaged against the index, untracked as all added. */
export async function lineCounts(dir: string, changes: WorkingChange[]): Promise<WorkingChange[]> {
  const read = (args: string[]) =>
    git(dir, ['diff', '--numstat', '-z', '--no-color', '--no-ext-diff', ...args], { timeoutMs: 30_000 }).then(
      parseNumstat,
      () => new Map<string, LineCounts>()
    )
  const [staged, unstaged] = await Promise.all([
    changes.some((change) => change.area === 'staged') ? read(['--cached', '-M']) : new Map<string, LineCounts>(),
    changes.some((change) => change.area === 'unstaged') ? read([]) : new Map<string, LineCounts>()
  ])
  const root = resolve(dir) + sep
  let counted = 0
  return Promise.all(
    changes.map(async (change): Promise<WorkingChange> => {
      if (change.area === 'staged') return { ...change, ...staged.get(change.path) }
      if (change.area === 'unstaged') return { ...change, ...unstaged.get(change.path) }
      if (change.area === 'untracked' && !isFolderRow(change.path) && counted++ < COUNTED_UNTRACKED) {
        const file = resolve(dir, change.path)
        if (file.startsWith(root)) return { ...change, ...(await countLines(file)) }
      }
      return change
    })
  )
}

/**
 * With `--untracked-files=all` Git lists every untracked file, except inside another checkout: a
 * folder holding its own `.git` comes as one row, its path ending in `/`.
 */
export const isFolderRow = (path: string) => path.endsWith('/')

/** Whether a nested checkout is a worktree (its `.git` a file pointing into a `worktrees/` folder) or a repository. */
async function nestedKind(dir: string): Promise<'worktree' | 'repo'> {
  const dotGit = resolve(dir, '.git')
  try {
    if ((await stat(dotGit)).isDirectory()) return 'repo'
    const pointer = await readFile(dotGit, 'utf8')
    return /^gitdir:.*[\\/]worktrees[\\/]/m.test(pointer) ? 'worktree' : 'repo'
  } catch {
    return 'repo'
  }
}

/** How many files a nested checkout tracks, null when Git cannot say quickly. */
async function trackedFiles(dir: string): Promise<number | null> {
  try {
    const out = await run('git', ['--no-optional-locks', '-C', dir, 'ls-files', '-z'], {
      timeoutMs: 10_000,
      reason: gitReason
    })
    return out.split('\0').filter(Boolean).length
  } catch {
    return null
  }
}

/**
 * Marks what the rows really are: a nested worktree or repository, untracked or staged by mistake
 * as an embedded repository (one row, never the user's edits here), and the files inside folders Git does not track at all, with that folder, so
 * the panel lists such a folder as one row instead of thousands.
 */
export async function describeUntracked(dir: string, changes: WorkingChange[]): Promise<WorkingChange[]> {
  const root = resolve(dir) + sep
  const nested = new Map<string, WorkingChange['nested']>()
  await Promise.all(
    changes
      .filter((change) => (change.area === 'untracked' && isFolderRow(change.path)) || change.nested)
      .map(async (change) => {
        const folder = resolve(dir, change.path)
        if (!(folder + sep).startsWith(root)) return
        const [kind, files] = await Promise.all([nestedKind(folder), trackedFiles(folder)])
        nested.set(change.path, { kind, files })
      })
  )
  // `--directory` names a folder Git tracks nothing in once, as `--untracked-files=normal` would
  const deep = changes.some(
    (change) => change.area === 'untracked' && !isFolderRow(change.path) && change.path.includes('/')
  )
  const folders = deep
    ? (
        await git(dir, ['ls-files', '--others', '--exclude-standard', '--directory', '--no-empty-directory', '-z'], {
          timeoutMs: 20_000
        }).catch(() => '')
      )
        .split('\0')
        .filter((path) => isFolderRow(path) && !nested.has(path))
        .sort((a, b) => a.length - b.length)
    : []
  return changes.map((change) => {
    const own = nested.get(change.path)
    if (own && (change.nested || change.area === 'untracked')) return { ...change, nested: own }
    if (change.area !== 'untracked') return change
    const folder = folders.find((each) => change.path.startsWith(each))
    return folder ? { ...change, folder } : change
  })
}

/** What the panel shows of a folder, with where a branch without upstream would be published. */
export async function workingTree(dir: string, project: string | null): Promise<WorkingTree> {
  const status = await readStatus(dir)
  const [target, stashes] = await Promise.all([
    status.branch && !status.upstream ? pushTarget(dir, status.branch) : null,
    listStashes(dir).catch(() => [])
  ])
  return {
    status: 'ready',
    dir,
    project,
    pushRemote: target?.remote ?? null,
    checkedAt: Date.now(),
    ...status,
    changes: await describeUntracked(dir, await lineCounts(dir, status.changes)),
    stashes: stashes.map(({ ref: _ref, ...entry }) => entry)
  }
}
