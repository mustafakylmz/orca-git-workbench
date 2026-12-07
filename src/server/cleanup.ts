// Removing the worktree of a branch that is merged. This deletes a folder, and `git worktree remove`
// itself takes ignored files along without a word, so everything that could be lost is looked for here,
// again at the very moment of removal. Whatever is found, or cannot be found out, refuses it by name.
// Nothing is ever forced, and every commit of the branch must already be in the main branch.
import { existsSync } from 'node:fs'
import { lstat, readdir, readlink, rename } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { t } from '../i18n.ts'
import type { MergedWorktree, RemovalCheck } from '../protocol.ts'
import { inTurn } from './changes.ts'
import { gitReason, run } from './exec.ts'
import { samePath } from './workspace.ts'

/** Names a reason spells out before it says how many more there are. */
const NAMED = 5
/** Files and folders looked through at most: a larger folder cannot be vouched for in reasonable time. */
export const MAX_ENTRIES = 400_000

/** Folders tools fill by themselves from what is committed: dependencies and caches. */
const DEPENDENCIES = new Set([
  'node_modules',
  '.venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.gradle',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.parcel-cache'
])
/** Folders a build writes, by names a person may also use: what is in them is looked at. */
const BUILDS = new Set(['dist', 'build', 'out', 'target', 'coverage'])
/** What a build does not write, or may have been put there by hand: settings, keys, databases, documents. */
const PERSONAL =
  /(^|\/)(\.env[^/]*|[^/]*\.(sqlite3?|db3?|mdb|sql|dump|bak|pem|key|p12|pfx|jks|keystore|kdbx|md|txt|rtf|docx?|xlsx?|pptx?|odt|ods|pdf|csv))$/i
const WRITTEN_BY_BUILDS = /(^|\/)[^/]*(licen[cs]e|notice|robots)[^/]*\.(txt|md)$/i

function git(dir: string, ...args: string[]) {
  return run('git', ['--no-optional-locks', '-C', dir, ...args], {
    timeoutMs: 60_000,
    maxBuffer: 256 * 1024 * 1024,
    reason: gitReason
  })
}
const zeroEnded = (out: string) => out.split('\0').filter(Boolean)
const some = (paths: string[]) =>
  paths.slice(0, NAMED).join(', ') + (paths.length > NAMED ? ` +${paths.length - NAMED}` : '')

export type Worktree = { dir: string; branch: string | null; locked: string | null; prunable: boolean }

/** Reads `git worktree list --porcelain -z`: the main checkout first, each worktree up to an empty field. */
export function parseWorktrees(out: string): Worktree[] {
  const trees: Worktree[] = []
  for (const field of out.split('\0')) {
    const [key = '', ...rest] = field.split(' ')
    const value = rest.join(' ')
    const last = trees.at(-1)
    if (key === 'worktree') trees.push({ dir: value, branch: null, locked: null, prunable: false })
    else if (!last) continue
    else if (key === 'branch') last.branch = value.replace(/^refs\/heads\//, '')
    else if (key === 'locked') last.locked = value
    else if (key === 'prunable') last.prunable = true
  }
  return trees
}

export const worktreesOf = async (dir: string) =>
  parseWorktrees(await git(dir, 'worktree', 'list', '--porcelain', '-z'))

/** The repository's main branch: what its remote calls so, else a local main or master; null when neither says. */
export async function mainBranch(dir: string): Promise<{ name: string; refs: string[] } | null> {
  const known = async (ref: string) =>
    git(dir, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`).then(
      () => true,
      () => false
    )
  const recorded = await git(dir, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD').catch(() => '')
  for (const name of recorded.trim() ? [recorded.trim().replace(/^origin\//, '')] : ['main', 'master']) {
    const refs: string[] = []
    for (const ref of [`refs/heads/${name}`, `refs/remotes/origin/${name}`]) if (await known(ref)) refs.push(ref)
    if (refs.length > 0) return { name, refs }
  }
  return null
}

/** Whether anyone is in a folder, as Orca knows it: `unknown` when it does not list the folder or cannot say. */
export type Activity = 'idle' | 'active' | 'unknown'

/**
 * Any open terminal counts, with an agent or not, and so does an agent in a chat that is not done. Only
 * a full and fresh answer makes a folder idle.
 */
export async function activityIn(host: OrcaWorkerApi['host'], dir: string): Promise<Activity> {
  try {
    const key = await samePath(dir)
    const { workspaces } = await host.call('workspace.list', { includeStatus: true })
    const here: typeof workspaces = []
    for (const row of workspaces)
      if ((row.hostId === null || row.hostId === 'local') && (await samePath(row.path)) === key) here.push(row)
    if (here.length === 0 || here.some((row) => !row.status)) return 'unknown'
    for (const { id, status } of here) {
      if (!['done', 'inactive'].includes(status!.state) || status!.terminalCount > 0) return 'active'
      const [{ terminals, truncated }, { agents }] = await Promise.all([
        host.call('terminal.list', { workspaceId: id }),
        host.call('agents.list', { workspaceId: id })
      ])
      if (terminals.length > 0 || truncated || agents.some((agent) => agent.state !== 'done')) return 'active'
    }
    return 'idle'
  } catch {
    return 'unknown'
  }
}

export type Surroundings = {
  /** The folders the person is in or looks at, which are never removed. */
  shown: string[]
  /** Every folder Orca has a workspace in. */
  workspaces: string[]
  activity: (dir: string) => Promise<Activity>
}

/** What Git leaves in a worktree's own folder while something is under way there. */
const UNDER_WAY = [
  'MERGE_HEAD',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'BISECT_LOG',
  'rebase-merge',
  'rebase-apply',
  'sequencer',
  'index.lock'
]

const inside = (path: string, folder: string) => {
  const rel = relative(folder, path)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/**
 * Of the files Git ignores, those that would be lost for good, and the folders that can be made again: a
 * well-known one that holds nothing tracked, and for a build's nothing that looks like a person's. Where
 * the disk does not tell `Build` from `build` (`foldsCase`), a file committed in one is in the other.
 */
export function sortIgnored(
  ignored: string[],
  tracked: string[],
  foldsCase: boolean
): { lost: string[]; remade: string[] } {
  const one = (path: string) => (foldsCase ? path.toLowerCase() : path)
  // a folder with anything committed in it is a source folder, whatever its name
  const sources = new Set<string>()
  for (const path of tracked)
    for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) sources.add(one(path.slice(0, at)))
  const lost: string[] = []
  const remade = new Set<string>()
  for (const path of ignored) {
    const parts = path.split('/')
    const at = parts
      .slice(0, -1)
      .findIndex(
        (name, i) => (DEPENDENCIES.has(name) || BUILDS.has(name)) && !sources.has(one(parts.slice(0, i + 1).join('/')))
      )
    const folder = at < 0 ? null : parts.slice(0, at + 1).join('/')
    const personal = at >= 0 && BUILDS.has(parts[at]!) && PERSONAL.test(path) && !WRITTEN_BY_BUILDS.test(path)
    // Git names a repository inside as a folder: whatever it holds, it is someone's
    if (!folder || personal || path.endsWith('/')) lost.push(path)
    else remade.add(folder)
  }
  return { lost, remade: [...remade].sort() }
}

/** Links that lead out of the folder, and repositories inside it; null when there is too much to look through. */
async function lookThrough(dir: string, tracked: Set<string>): Promise<{ links: string[]; nested: string[] } | null> {
  const links: string[] = []
  const nested: string[] = []
  const queue = ['']
  let seen = 0
  while (queue.length > 0) {
    const at = queue.pop()!
    for (const entry of await readdir(join(dir, at), { withFileTypes: true })) {
      if (++seen > MAX_ENTRIES) return null
      const path = at ? `${at}/${entry.name}` : entry.name
      if (entry.name === '.git') {
        if (at) nested.push(at)
        continue
      }
      if (entry.isSymbolicLink()) {
        const target = resolve(join(dir, at), await readlink(join(dir, path)))
        if (!tracked.has(path) && !inside(target, dir)) links.push(path)
      } else if (entry.isDirectory()) queue.push(path)
    }
  }
  return { links, nested }
}

/**
 * Everything that speaks against removing the worktree a branch is merged in, each said by name; none
 * means it can go. `extras` are the folders that go with it and can be made again.
 */
export async function checkRemoval(
  from: string,
  wanted: Pick<MergedWorktree, 'branch' | 'dir'>,
  around: Surroundings
): Promise<RemovalCheck> {
  const key = await samePath(wanted.dir)
  const trees = await Promise.all(
    (await worktreesOf(from)).map(async (tree) => ({ ...tree, key: await samePath(tree.dir) }))
  )
  const tree = trees.find((each) => each.key === key)
  const refuse = (...blockers: string[]): RemovalCheck => ({ blockers, extras: [], main: null })
  // what is asked for must be what is there now; with the folder itself in doubt nothing else is looked at
  if (!tree || tree.branch !== wanted.branch || tree.prunable || !existsSync(key))
    return refuse(t('clean.gone', wanted.dir, wanted.branch))
  if (tree === trees[0]) return refuse(t('clean.isMain'))
  const shown = await Promise.all(around.shown.map(samePath))
  if (shown.some((each) => each === key || inside(each, key))) return refuse(t('clean.isShown'))

  const blockers: string[] = []
  if (tree.locked !== null) blockers.push(t('clean.locked', tree.locked || '-'))
  const gitDir = (await git(key, 'rev-parse', '--absolute-git-dir')).trim()
  if (UNDER_WAY.some((name) => existsSync(join(gitDir, name)))) blockers.push(t('clean.underWay'))

  const activity = await around.activity(key)
  if (activity !== 'idle') blockers.push(t(activity === 'active' ? 'clean.active' : 'clean.unknown'))

  const main = await mainBranch(from)
  const unmerged = main
    ? Number((await git(from, 'rev-list', '--count', `refs/heads/${tree.branch}`, '--not', ...main.refs)).trim())
    : null
  if (!main) blockers.push(t('clean.noMain'))
  else if (unmerged !== 0) blockers.push(t('clean.commits', unmerged!, main.name))

  const status = zeroEnded(
    await git(
      key,
      'status',
      '--porcelain=v1',
      '-z',
      '--no-renames',
      '--untracked-files=all',
      '--ignore-submodules=none'
    )
  ).map((record) => record.slice(3))
  if (status.length > 0) blockers.push(t('clean.changed', some(status)))
  // files Git was told not to look at: an edit there shows in no status
  const flagged = zeroEnded(await git(key, 'ls-files', '-v', '-z')).map((each) => [each[0]!, each.slice(2)] as const)
  const unseen = flagged.filter(([flag, path]) => /[a-z]/.test(flag) || (flag === 'S' && existsSync(join(key, path))))
  if (unseen.length > 0) blockers.push(t('clean.unseen', some(unseen.map(([, path]) => path))))

  const tracked = flagged.map(([, path]) => path)
  const ignored = zeroEnded(await git(key, 'ls-files', '--others', '--ignored', '--exclude-standard', '-z'))
  // every worktree has a .git: found by another case, the disk folds case
  const { lost, remade } = sortIgnored(ignored, tracked, existsSync(join(key, '.GIT')))
  if (lost.length > 0) blockers.push(t('clean.ignored', some(lost)))

  const found = await lookThrough(key, new Set(tracked))
  if (!found) blockers.push(t('clean.tooLarge'))
  const within = [...trees.map((each) => each.key), ...(await Promise.all(around.workspaces.map(samePath)))]
  const nested = new Set([
    ...within.filter((each) => inside(each, key)).map((each) => relative(key, each).split(sep).join('/')),
    ...(found?.nested ?? [])
  ])
  if (nested.size > 0) blockers.push(t('clean.nested', some([...nested].sort())))
  if (found && found.links.length > 0) blockers.push(t('clean.links', some(found.links.sort())))

  // on Windows a folder something stands or reads in is deleted in part; a rename onto itself tells before
  if (blockers.length === 0 && process.platform === 'win32') {
    const held = await rename(key, key).then(
      () => false,
      () => true
    )
    if (held) blockers.push(t('clean.held'))
  }
  return { blockers, extras: remade, main: main?.name ?? null }
}

/**
 * Removes the worktree, after looking at everything again. `remove` is Orca's own removal, without force:
 * it refuses by itself what is not committed and a terminal it cannot stop.
 */
export function removeMerged(
  from: string,
  wanted: Pick<MergedWorktree, 'branch' | 'dir'>,
  around: Surroundings,
  remove: (dir: string) => Promise<void>
): Promise<string> {
  // the panel's own writes in that folder are done before it is looked at, and none starts meanwhile
  return inTurn(wanted.dir, async () => {
    const { blockers } = await checkRemoval(from, wanted, around)
    if (blockers.length > 0) throw new Error([t('clean.refused'), ...blockers].join(' '))
    await remove(wanted.dir)
    const left = await lstat(wanted.dir).then(
      () => true,
      () => false
    )
    if (left) throw new Error(t('clean.partly', wanted.dir))
    return t('clean.done', wanted.dir, wanted.branch)
  })
}
