// Moves a worktree's branch to a commit ahead of it, or leaves the folder exactly as it was. Git
// checks before it writes, but a checkout that dies halfway (a filter such as Git LFS failing, a
// file another program holds open, a hook refusing the branch) leaves the files it had already
// written. Those, and only those, are put back here; a file that was already changed is never touched.
import { lstat, readlink, rm, rmdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { t } from '../i18n.ts'
import { gitReason, run } from './exec.ts'

/** Names a refusal spells out before it says how many more there are. */
const NAMED = 5

/** One path that differs between two commits: Git's letter (A, M, D or T) and the new blob. */
type Moved = { status: string; path: string; blob: string; submodule: boolean }

function git(dir: string, args: string[], options: { input?: string; timeoutMs?: number } = {}) {
  return run('git', ['--no-optional-locks', '--literal-pathspecs', '-C', dir, ...args], {
    timeoutMs: 60_000,
    reason: gitReason,
    ...options
  })
}

/** Reads `diff-tree -r -z --no-renames`: `:<mode> <mode> <blob> <blob> <letter>`, then the path. */
export function parseRawDiff(out: string): Moved[] {
  const fields = out.split('\0')
  const moved: Moved[] = []
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [before = '', after = '', , blob = '', status = ''] = fields[i]!.split(' ')
    moved.push({ status, path: fields[i + 1]!, blob, submodule: before === ':160000' || after === '160000' })
  }
  return moved
}

const movedBetween = async (dir: string, from: string, to: string) =>
  parseRawDiff(await git(dir, ['diff-tree', '-r', '-z', '--no-renames', from, to]))

const kindOf = (file: string) =>
  lstat(file).then(
    (info) => (info.isDirectory() ? 'folder' : info.isSymbolicLink() ? 'link' : 'file'),
    () => null
  )

const some = (paths: string[]) =>
  paths.slice(0, NAMED).join(', ') + (paths.length > NAMED ? ` +${paths.length - NAMED}` : '')

/**
 * Files on disk that Git does not track and the move would write over, ignored ones included: a
 * `.env` nobody commits is lost for good once Git writes another in its place.
 */
async function inTheWay(dir: string, moved: Moved[]): Promise<string[]> {
  // on a disk that ignores case, a file renamed only in case is found under its new name too
  const leaving = new Set(moved.filter((each) => each.status === 'D').map((each) => each.path.toLowerCase()))
  const found: string[] = []
  for (const each of moved) {
    if (each.status !== 'A' || each.submodule || leaving.has(each.path.toLowerCase())) continue
    const kind = await kindOf(join(dir, each.path))
    if (kind === 'file' || kind === 'link') found.push(each.path)
  }
  return found
}

/** Why the folder cannot move from one commit to the other, as files Git does not track stand in the way. */
export async function blockedByUntracked(dir: string, from: string, to: string): Promise<string | null> {
  const files = await inTheWay(dir, await movedBetween(dir, from, to))
  return files.length > 0 ? t('merge.inTheWay', some(files)) : null
}

/** Every tracked file with uncommitted changes. The panel's own list is cut at some length; this one never is. */
async function changedFiles(dir: string): Promise<Set<string>> {
  const out = await git(dir, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=no'])
  return new Set(out.split('\0').map((record) => record.slice(3)))
}

/**
 * Fast-forwards the checked-out branch from `from` to `to`. When Git fails, whatever it had written
 * goes back before the reason is thrown.
 */
export async function fastForward(dir: string, from: string, to: string): Promise<void> {
  const moved = await movedBetween(dir, from, to)
  const blocked = await inTheWay(dir, moved)
  if (blocked.length > 0) throw new Error(t('merge.inTheWay', some(blocked)))
  const missing = await missingFolders(dir, moved)
  const changed = await changedFiles(dir)
  try {
    await git(dir, ['merge', '--ff-only', '--no-edit', '--no-overwrite-ignore', to], { timeoutMs: 120_000 })
  } catch (error) {
    const head = await git(dir, ['rev-parse', '--verify', 'HEAD^{commit}']).then(
      (out) => out.trim(),
      () => null
    )
    // the branch did move, such as when only the answer came too late: there is nothing to put back
    if (head === to) return
    const reason = error instanceof Error ? error.message : String(error)
    const left = head === from ? await putBack(dir, from, to, moved, changed, missing) : []
    throw new Error(left.length > 0 ? `${reason} ${t('merge.notRestored', some(left))}` : reason)
  }
}

/** The folders the added files need that are not there yet, the deepest first. */
async function missingFolders(dir: string, moved: Moved[]): Promise<string[]> {
  const folders = new Set<string>()
  for (const each of moved) {
    if (each.status !== 'A') continue
    for (let at = dirname(each.path); at !== '.' && !folders.has(at); at = dirname(at)) {
      if (await kindOf(join(dir, at))) break
      folders.add(at)
    }
  }
  return [...folders].sort((a, b) => b.length - a.length)
}

/** The blob each file on disk would be stored as, through the same filters Git applies. */
async function blobsOf(dir: string, paths: string[]): Promise<Map<string, string>> {
  const blobs = new Map<string, string>()
  const files: string[] = []
  for (const path of paths) {
    const kind = await kindOf(join(dir, path))
    if (kind === 'link') {
      const input = await readlink(join(dir, path))
      blobs.set(path, (await git(dir, ['hash-object', '--stdin'], { input })).trim())
    } else if (kind === 'file' && !/[\r\n]/.test(path)) files.push(path)
  }
  if (files.length === 0) return blobs
  const out = await git(dir, ['hash-object', '--stdin-paths'], { input: files.join('\n') + '\n' })
  for (const [i, blob] of out.trim().split(/\r?\n/).entries()) blobs.set(files[i]!, blob)
  return blobs
}

/**
 * Puts back what a failed fast-forward wrote: a file that now holds exactly the new commit's version,
 * or that Git removed. Anything else on disk is someone's work and stays. Answers the files that
 * still differ from how they were.
 */
async function putBack(
  dir: string,
  from: string,
  to: string,
  moved: Moved[],
  changed: Set<string>,
  missing: string[]
): Promise<string[]> {
  const ours = moved.filter((each) => !each.submodule && !changed.has(each.path))
  try {
    // the index moved but the branch did not: the two-way merge Git itself uses takes both back, and
    // refuses rather than write over a file changed meanwhile
    const staged = new Set(
      (await git(dir, ['diff-index', '--cached', '--name-only', '-z', '--no-renames', from])).split('\0')
    )
    if (ours.some((each) => staged.has(each.path))) {
      await git(dir, ['read-tree', '-m', '-u', to, from])
    } else {
      const blobs = await blobsOf(
        dir,
        ours.map((each) => each.path)
      )
      const restore: string[] = []
      for (const each of ours) {
        const now = await kindOf(join(dir, each.path))
        const written = now !== null && now !== 'folder' && blobs.get(each.path) === each.blob
        if (each.status === 'A') {
          if (written) await rm(join(dir, each.path), { force: true })
        } else if (now === null || written) restore.push(each.path)
      }
      // the attributes first: they decide how the other files are written
      const attributes = restore.filter((path) => /(^|\/)\.gitattributes$/.test(path))
      for (const paths of [attributes, restore.filter((path) => !attributes.includes(path))]) {
        if (paths.length === 0) continue
        await git(dir, ['restore', '--worktree', '--pathspec-from-file=-', '--pathspec-file-nul'], {
          input: paths.join('\0') + '\0'
        })
      }
    }
    for (const folder of missing) await rmdir(join(dir, folder)).catch(() => undefined)
  } catch {
    // what could not be put back is named below
  }
  const paths = new Set(ours.map((each) => each.path))
  const still = await git(dir, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all']).catch(
    () => null
  )
  if (still === null) return [...paths]
  return still
    .split('\0')
    .map((record) => record.slice(3))
    .filter((path) => paths.has(path))
}
