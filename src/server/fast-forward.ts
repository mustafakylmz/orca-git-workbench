// Moves a worktree's branch to a commit ahead of it, or leaves the folder as it was. Git checks before
// it writes, but a checkout that dies halfway leaves the files it had already written. So what can
// stop it is tried first, with nothing touched: the branch update and its hooks, the filters that
// write files (Git LFS), and files another program holds open.
//
// Should Git still stop halfway, the way back can destroy nothing. A file is taken away only when it
// is byte for byte what Git wrote, and an original, copied aside beforehand, goes back only where
// nothing stands. Anything else on disk may be someone's work: it is left alone and named.
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
  chmod,
  copyFile,
  link as linkFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  rmdir,
  symlink,
  unlink,
  utimes
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { t } from '../i18n.ts'
import { gitReason, run } from './exec.ts'

/** Names a refusal spells out before it says how many more there are. */
const NAMED = 5
/** Files looked at or copied at a time. */
const AT_ONCE = 16
const NO_BLOB = /^0+$/

/** One path that differs between two commits: Git's letter (A, M, D or T) and its entry on both sides. */
type Moved = {
  status: string
  path: string
  old: { mode: string; blob: string }
  new: { mode: string; blob: string }
  submodule: boolean
}

type GitOptions = { input?: string; timeoutMs?: number; env?: Record<string, string> }

function git(dir: string, args: string[], options: GitOptions = {}) {
  return run('git', ['--no-optional-locks', '--literal-pathspecs', '-C', dir, ...args], {
    timeoutMs: 60_000,
    reason: gitReason,
    ...options
  })
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const zeroEnded = (items: string[]) => items.map((item) => `${item}\0`).join('')
const some = (paths: string[]) =>
  paths.slice(0, NAMED).join(', ') + (paths.length > NAMED ? ` +${paths.length - NAMED}` : '')

/** Runs `work` over every item, a few at a time; the first failure is the answer's. */
async function each<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  for (let at = 0; at < items.length; at += AT_ONCE) await Promise.all(items.slice(at, at + AT_ONCE).map(work))
}

/** Reads `diff-tree -r -z --no-renames`: `:<mode> <mode> <blob> <blob> <letter>`, then the path. */
export function parseRawDiff(out: string): Moved[] {
  const fields = out.split('\0')
  const moved: Moved[] = []
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [before = '', after = '', oldBlob = '', newBlob = '', status = ''] = fields[i]!.replace(/^:/, '').split(' ')
    moved.push({
      status,
      path: fields[i + 1]!,
      old: { mode: before, blob: oldBlob },
      new: { mode: after, blob: newBlob },
      submodule: before === '160000' || after === '160000'
    })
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

/** The folders listed once while nothing changes in them. */
type Listed = Map<string, Promise<string[]>>

/**
 * The name a folder really holds for `path`: spelled exactly so, else, on a disk that ignores case,
 * the one spelled otherwise. Null when there is none.
 */
async function nameOnDisk(dir: string, path: string, listed?: Listed): Promise<string | null> {
  const name = basename(path)
  const folder = dirname(path)
  const listing = listed?.get(folder) ?? readdir(join(dir, folder)).catch(() => [])
  listed?.set(folder, listing)
  const names = await listing
  if (names.includes(name)) return name
  if (!(await kindOf(join(dir, path)))) return null
  return names.find((each) => each.toLowerCase() === name.toLowerCase()) ?? null
}

/**
 * Files on disk that Git does not track and the move would write over, ignored ones included: a
 * `.env` nobody commits is lost for good once Git writes another in its place.
 */
async function inTheWay(dir: string, moved: Moved[]): Promise<string[]> {
  // a tracked file that goes makes room, also for one whose name differs only in case
  const leaving = new Set(moved.filter((one) => one.status === 'D').map((one) => one.path.toLowerCase()))
  const found = new Set<string>()
  await each(
    moved.filter((one) => one.status === 'A' && !one.submodule),
    async ({ path }) => {
      for (let at = path; at !== '.'; at = dirname(at)) {
        const kind = await kindOf(join(dir, at))
        if ((kind === 'file' || kind === 'link') && !leaving.has(at.toLowerCase())) found.add(at)
        if (kind === 'folder' && at !== path) break
      }
    }
  )
  return [...found].sort()
}

/**
 * Submodules that take the place of files or folders, or give theirs to some. Git leaves a submodule's
 * folder to itself, so a checkout that died halfway there could not be taken back.
 */
export function submoduleSwaps(moved: Moved[]): string[] {
  const within = (inner: string, outer: string) => inner === outer || inner.startsWith(`${outer}/`)
  const files = moved.filter((one) => !one.submodule)
  return moved
    .filter((one) => one.submodule)
    .filter(
      ({ path, old, new: now }) =>
        // a file on one side and a submodule on the other; a submodule that is only new, gone or moved on is none
        (old.mode !== now.mode && !NO_BLOB.test(old.blob) && !NO_BLOB.test(now.blob)) ||
        files.some((file) => within(file.path, path) || within(path, file.path))
    )
    .map((one) => one.path)
}

async function blockedMove(dir: string, moved: Moved[]): Promise<string | null> {
  const swaps = submoduleSwaps(moved)
  if (swaps.length > 0) return t('merge.submoduleSwap', some(swaps))
  const files = await inTheWay(dir, moved)
  return files.length > 0 ? t('merge.inTheWay', some(files)) : null
}

/** Why the folder cannot move from one commit to the other, before anything is touched; null when it can. */
export const blockedBetween = async (dir: string, from: string, to: string): Promise<string | null> =>
  blockedMove(dir, await movedBetween(dir, from, to))

/** Every tracked file with uncommitted changes. The panel's own list is cut at some length; this one never is. */
async function changedFiles(dir: string): Promise<Set<string>> {
  const out = await git(dir, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=no'])
  return new Set(out.split('\0').map((record) => record.slice(3)))
}

/**
 * Writes files of a commit into a scratch folder, exactly as Git would write them into the worktree:
 * line endings, filters and the commit's own attributes included.
 */
function writerOf(dir: string, scratch: string, commit: string) {
  const folder = join(scratch, 'new')
  const env = { GIT_INDEX_FILE: join(scratch, 'index') }
  let ready: Promise<string> | null = null
  const prepare = async () => {
    await mkdir(folder, { recursive: true })
    await git(dir, ['read-tree', commit], { env })
    return (await git(dir, ['rev-parse', '--absolute-git-dir'])).trim()
  }
  const index = () => (ready ??= prepare())
  return {
    folder,
    async write(paths: string[]): Promise<void> {
      if (paths.length === 0) return
      const gitDir = await index()
      // the scratch folder can be deeper than the worktree: a long path must not fail here alone
      const place = ['-c', 'core.longpaths=true', `--git-dir=${gitDir}`, `--work-tree=${folder}`]
      const args = [...place, 'checkout-index', '--force', '-z', '--stdin']
      await git(folder, args, { env, input: zeroEnded(paths), timeoutMs: 120_000 })
    },
    /** The paths some filter writes, such as Git LFS. */
    async filtered(paths: string[]): Promise<string[]> {
      const drivers = await git(dir, ['config', '--get-regexp', '^filter\\..*\\.(smudge|process)$']).catch(() => '')
      if (!drivers.trim() || paths.length === 0) return []
      await index()
      const out = await git(dir, ['check-attr', '--cached', '-z', '--stdin', 'filter'], {
        env,
        input: zeroEnded(paths)
      })
      const fields = out.split('\0')
      return paths.filter((_, i) => !['unspecified', 'unset', undefined].includes(fields[i * 3 + 2]))
    }
  }
}

type Writer = ReturnType<typeof writerOf>

/** Tries everything that could stop Git halfway while nothing is touched yet; throws why it would. */
async function rehearse(
  dir: string,
  from: string,
  to: string,
  moved: Moved[],
  ours: Moved[],
  writer: Writer,
  listed: Listed
): Promise<void> {
  // prepared and taken back: the hooks and the lock answer as they will, and no ref moves
  const branch = (await git(dir, ['symbolic-ref', 'HEAD'])).trim()
  const input = `start\nupdate ${branch} ${to} ${from}\nprepare\nabort\n`
  await git(dir, ['update-ref', '--stdin'], { input }).catch((error: unknown) => {
    // a Git too old to prepare a ref says so; it then goes without this rehearsal
    if (!/unknown command/.test(reasonOf(error))) throw new Error(t('merge.wouldStop', reasonOf(error)))
  })
  const written = ours.filter((one) => one.status !== 'D').map((one) => one.path)
  await writer
    .filtered(written)
    .then(writer.write)
    .catch((error: unknown) => {
      throw new Error(t('merge.wouldStop', reasonOf(error)))
    })
  if (process.platform !== 'win32') return
  // Windows lets no one replace a file a program holds open, and a rename onto itself asks just that.
  // Git cannot read such a file either and may call it changed, so those are asked too
  const held: string[] = []
  await each(
    moved.filter((one) => one.status !== 'A' && !one.submodule),
    async ({ path }) => {
      const name = await nameOnDisk(dir, path, listed)
      if (!name) return
      const file = join(dir, dirname(path), name)
      if ((await kindOf(file)) === 'file') await rename(file, file).catch(() => held.push(path))
    }
  )
  if (held.length > 0) throw new Error(t('merge.inUse', some(held.sort())))
}

/** A file as it was before the merge: its real name, and its copy or where its link leads. */
type Original = {
  path: string
  file: string
  mode: number
  size: number
  /** When it was last written, in milliseconds and their fractions. */
  at: number
  copy: string | null
  link: string | null
}

async function keepOriginals(dir: string, scratch: string, ours: Moved[], listed: Listed): Promise<Original[]> {
  const folder = join(scratch, 'old')
  await mkdir(folder)
  const kept: Original[] = []
  await each(
    ours.filter((one) => one.status !== 'A').map((one, i) => ({ path: one.path, copy: join(folder, String(i)) })),
    async ({ path, copy }) => {
      const name = await nameOnDisk(dir, path, listed)
      // a file left out of a sparse checkout is not on disk, and Git will not write it
      if (!name) return
      const file = join(dir, dirname(path), name)
      const info = await lstat(file)
      const link = info.isSymbolicLink() ? await readlink(file) : null
      if (link === null) await copyFile(file, copy, constants.COPYFILE_FICLONE)
      const { mode, size, mtimeMs: at } = info
      kept.push({ path, file, mode, size, at, copy: link === null ? copy : null, link })
    }
  )
  return kept
}

/** The folders the added files need that are not there yet, spelled so, the deepest first. */
async function newFolders(dir: string, ours: Moved[], listed: Listed): Promise<string[]> {
  const folders = new Set<string>()
  for (const { path, status } of ours) {
    if (status !== 'A') continue
    for (let at = dirname(path); at !== '.' && !folders.has(at); at = dirname(at)) {
      const there = (await kindOf(join(dir, at))) === 'folder'
      if (there && (await nameOnDisk(dir, at, listed)) === basename(at)) break
      folders.add(at)
    }
  }
  return [...folders].sort((a, b) => b.length - a.length)
}

/** Whether two files, or two links, hold the same; a file that cannot be read is never the same. */
async function same(a: string, b: string): Promise<boolean> {
  try {
    const [x, y] = await Promise.all([lstat(a), lstat(b)])
    if (x.isSymbolicLink() || y.isSymbolicLink())
      return x.isSymbolicLink() && y.isSymbolicLink() && (await readlink(a)) === (await readlink(b))
    if (!x.isFile() || !y.isFile() || x.size !== y.size) return false
    const [left, right] = await Promise.all([readFile(a), readFile(b)])
    return left.equals(right)
  } catch {
    return false
  }
}

/** Whether a file is still, or again, as it was. Its time and size say so for one that cannot be read. */
async function asItWas({ file, mode, size, at, copy, link }: Original): Promise<boolean> {
  const info = await lstat(file).catch(() => null)
  if (!info) return false
  if (link !== null) return info.isSymbolicLink() && (await readlink(file).catch(() => null)) === link
  if (!info.isFile() || (info.mode & 0o111) !== (mode & 0o111)) return false
  return (info.size === size && info.mtimeMs === at) || same(file, copy!)
}

/**
 * Gives the index back the entries a failed merge moved: those that are now exactly the new commit's.
 * Anything else in it, staged before or meanwhile, stays. Answers the paths it could not give back.
 */
async function putBackIndex(dir: string, from: string, ours: Moved[]): Promise<string[]> {
  const raw = await git(dir, ['diff-index', '--cached', '--raw', '--no-abbrev', '-z', '--no-renames', from])
  const now = new Map(parseRawDiff(raw).map((one) => [one.path, one]))
  const staged = ours.filter((one) => {
    const entry = now.get(one.path)
    return entry !== undefined && entry.new.blob === one.new.blob && entry.new.mode === one.new.mode
  })
  if (staged.length === 0) return []
  // what goes first makes room for what comes back, such as a folder for the file it replaced
  const removals = staged.filter((one) => NO_BLOB.test(one.old.blob))
  const entries = staged.filter((one) => !removals.includes(one))
  const lines = [
    ...removals.map((one) => `0 ${one.old.blob}\t${one.path}`),
    ...entries.map((one) => `${one.old.mode} ${one.old.blob}\t${one.path}`)
  ]
  return git(dir, ['update-index', '-z', '--index-info'], { input: zeroEnded(lines) }).then(
    () => [],
    () => staged.map((one) => one.path)
  )
}

/**
 * Removes a file that is exactly what Git wrote. It is moved aside and looked at again before it goes:
 * an edit that lands between the look and the removal goes back, or stays beside the file.
 */
async function takeAway(file: string, written: string): Promise<void> {
  if (!(await same(file, written))) return
  const aside = `${file}.${randomUUID().slice(0, 8)}`
  await rename(file, aside)
  // a link never replaces what stands at its name, as a rename back could
  if (!(await same(aside, written))) await linkFile(aside, file)
  await unlink(aside)
}

/** Whether two paths lead to one file, as names that differ only in case do on some disks. */
const oneFile = async (a: string, b: string) => {
  const [x, y] = await Promise.all([lstat(a).catch(() => null), lstat(b).catch(() => null)])
  return x !== null && y !== null && x.dev === y.dev && x.ino === y.ino
}

/**
 * Takes away what Git wrote before it stopped and puts the originals back where nothing stands. Every
 * file is on its own: one that cannot be read or moved keeps none of the others. Answers the files
 * that are not as they were.
 */
async function putBackFiles(
  dir: string,
  ours: Moved[],
  originals: Original[],
  folders: string[],
  writer: Writer
): Promise<string[]> {
  const before = new Map(originals.map((original) => [original.path, original]))
  const left = new Set<string>()
  const suspects: string[] = []
  await each(
    ours.filter((one) => one.status !== 'D'),
    async ({ path, status }) => {
      const original = before.get(path)
      const here = status === 'A' ? (await nameOnDisk(dir, path)) === basename(path) : await kindOf(join(dir, path))
      if (here && !(original && (await asItWas(original)))) suspects.push(path)
    }
  )
  // all at once, else one by one: the file Git stopped at may stop here too, and it alone
  await writer.write(suspects).catch(async () => {
    for (const path of suspects)
      if (!(await kindOf(join(writer.folder, path)))) await writer.write([path]).catch(() => undefined)
  })
  await each(suspects, (path) => takeAway(join(dir, path), join(writer.folder, path)).catch(() => undefined))
  for (const folder of folders) await rmdir(join(dir, folder)).catch(() => undefined)
  await each(originals, async (original) => {
    const { path, file, mode, at, copy, link } = original
    try {
      if (!(await kindOf(file))) {
        await mkdir(dirname(file), { recursive: true })
        if (link !== null) await symlink(link, file)
        else {
          // exclusive: a file someone made there meanwhile is never written over
          await copyFile(copy!, file, constants.COPYFILE_EXCL)
          await chmod(file, mode)
          await utimes(file, at / 1000, at / 1000)
        }
      }
    } catch {
      // named below
    }
    if (!(await asItWas(original))) left.add(path)
  })
  const spelled = new Map(originals.map((original) => [original.path.toLowerCase(), original.file]))
  for (const { path, status } of ours) {
    // a folder is back where a file had taken its place
    if (status !== 'A' || [null, 'folder'].includes(await kindOf(join(dir, path)))) continue
    if ((await nameOnDisk(dir, path)) !== basename(path)) continue
    // under a folder renamed only in case, the old file answers to the new path too
    const twin = spelled.get(path.toLowerCase())
    if (!twin || !(await oneFile(join(dir, path), twin))) left.add(path)
  }
  return [...left]
}

/**
 * Fast-forwards the checked-out branch from `from` to `to`. Refused, with nothing touched, when
 * something would stop it halfway; should Git stop all the same, what it wrote is taken back before
 * the reason is thrown.
 */
export async function fastForward(dir: string, from: string, to: string): Promise<void> {
  const moved = await movedBetween(dir, from, to)
  const blocked = await blockedMove(dir, moved)
  if (blocked) throw new Error(blocked)
  const changed = await changedFiles(dir)
  // Git writes no file that already has uncommitted changes: it refuses, or finds nothing to do there
  const ours = moved.filter((one) => !one.submodule && !changed.has(one.path))
  const scratch = await mkdtemp(join(tmpdir(), 'git-workbench-'))
  try {
    const writer = writerOf(dir, scratch, to)
    const listed: Listed = new Map()
    await rehearse(dir, from, to, moved, ours, writer, listed)
    const [originals, folders] = await Promise.all([
      keepOriginals(dir, scratch, ours, listed),
      newFolders(dir, ours, listed)
    ])
    const flags = ['--ff-only', '--no-edit', '--no-overwrite-ignore', '--no-autostash']
    await git(dir, ['merge', ...flags, to], { timeoutMs: 120_000 }).catch(async (error: unknown) => {
      const head = (await git(dir, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim()
      // the branch did move, such as when only the answer came too late: there is nothing to take back
      if (head === to) return
      // what someone committed meanwhile is theirs, whatever it holds
      const theirs = new Set(head === from ? [] : (await movedBetween(dir, from, head)).map((one) => one.path))
      const mine = ours.filter((one) => !theirs.has(one.path))
      const left = new Set([
        ...(await putBackIndex(dir, from, mine).catch(() => mine.map((one) => one.path))),
        ...(await putBackFiles(
          dir,
          mine,
          originals.filter((original) => !theirs.has(original.path)),
          folders,
          writer
        ))
      ])
      const reason = reasonOf(error)
      throw new Error(left.size > 0 ? `${reason} ${t('merge.notRestored', some([...left].sort()))}` : reason)
    })
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
  }
}
