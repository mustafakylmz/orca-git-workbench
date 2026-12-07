// A stash opened to its files, applied and dropped. Every worktree of the repository shares one list,
// and `stash@{n}` renumbers whenever another agent adds or drops an entry, so a stash is always named
// by its commit. That commit's parents hold the rest of it: the commit it was made on, what was
// staged, and, when there were any, the untracked files.
import { resolve } from 'node:path'
import { names, t } from '../i18n.ts'
import type { CommitFile, StashContents, StashFile } from '../protocol.ts'
import { inQueue, listStashes, readStatus } from './changes.ts'
import { gitReason, run } from './exec.ts'
import { commitFiles, commitPaths } from './history.ts'
import { samePath } from './workspace.ts'

/** Times a drop starts over when the list moved under it. */
const DROP_TRIES = 5
/** Times a stash dropped by mistake is put back before it is named instead, and the wait between them. */
const STORE_TRIES = 10
const STORE_WAIT_MS = 100
/** Git's own words in English, so what it says can be read. */
const ENGLISH = { LC_ALL: 'C', LANGUAGE: 'C' }

function git(
  dir: string,
  args: string[],
  options: { env?: Record<string, string> } = {},
  said?: (text: string) => void
) {
  return run('git', ['--no-optional-locks', '-C', dir, ...args], {
    timeoutMs: 60_000,
    reason: (stderr) => {
      said?.(stderr)
      return gitReason(stderr)
    },
    ...options
  })
}

type Entry = Awaited<ReturnType<typeof listStashes>>[number]
type Lister = (dir: string) => Promise<Entry[]>

/** The commits that hold a stash's parts; a stash made by hand may have only its own. */
async function partsOf(dir: string, oid: string): Promise<{ staged: string | null; untracked: string | null }> {
  const out = await git(dir, ['rev-list', '--parents', '--max-count=1', oid, '--'])
  const [, , staged = null, untracked = null] = out.trim().split(/\s+/)
  return { staged, untracked }
}

/** The files one part of a stash holds, as many as a commit lists, and every path of it. */
const part = async (dir: string, oid: string | null) =>
  oid ? { oid, files: (await commitFiles(dir, oid)).files, paths: await commitPaths(dir, oid) } : null

/** What was staged but is not in the stash's own files: staged, then put back on disk before stashing. */
const onlyStaged = (staged: string[], own: string[]): Set<string> => {
  const known = new Set(own)
  return new Set(staged.filter((path) => !known.has(path)))
}

/**
 * The files a stash holds, tracked ones first, then those only staged, then the untracked ones. Each
 * names the commit its diff is read from.
 */
export async function stashFiles(dir: string, oid: string): Promise<StashContents> {
  if (!(await listStashes(dir)).some((each) => each.oid === oid)) throw new Error(t('git.noSuchStash'))
  const { staged, untracked } = await partsOf(dir, oid)
  const [own, index, loose] = await Promise.all([part(dir, oid), part(dir, staged), part(dir, untracked)])
  const stagedOnly = onlyStaged(index?.paths ?? [], own!.paths)
  const held = (each: typeof own, only: (file: CommitFile) => boolean = () => true, status?: string): StashFile[] =>
    (each?.files ?? []).filter(only).map((file) => ({ ...file, ...(status ? { status } : {}), holder: each!.oid }))
  return {
    files: [...held(own), ...held(index, (file) => stagedOnly.has(file.path)), ...held(loose, undefined, '?')],
    fileCount: own!.paths.length + stagedOnly.size + (loose?.paths.length ?? 0)
  }
}

/**
 * Runs `work` alone among the panel's stash actions in this repository, whichever worktree they come
 * from: the list is one for all of them. A git command run outside the panel is not held back by it.
 */
export async function inStashTurn<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const common = (await git(dir, ['rev-parse', '--git-common-dir'])).trim()
  return inQueue(`stashes:${await samePath(resolve(dir, common))}`, work)
}

/**
 * Stashes every change, untracked files included. Answers whether it made a stash and which: the new
 * one made on this branch and commit with these words, never just the one on top, which can be
 * another worktree's. Null when that does not single it out.
 */
export function stashAll(
  dir: string,
  message: string,
  list: Lister = listStashes
): Promise<{ made: boolean; oid: string | null }> {
  return inStashTurn(dir, async () => {
    const known = new Set((await list(dir)).map((each) => each.oid))
    const [head, branch] = await Promise.all([
      git(dir, ['rev-parse', '--verify', 'HEAD^{commit}']),
      git(dir, ['branch', '--show-current'])
    ])
    // no pathspec here, and `--literal-pathspecs` would make Git leave the untracked files behind
    await git(dir, ['stash', 'push', '--include-untracked', '--message', message])
    const mine: string[] = []
    for (const each of await list(dir)) {
      if (known.has(each.oid) || oneLine(each.message) !== oneLine(message)) continue
      if (branch.trim() && each.branch !== branch.trim()) continue
      const base = await git(dir, ['rev-parse', '--verify', `${each.oid}^1`])
      if (base.trim() === head.trim()) mine.push(each.oid)
    }
    return { made: mine.length > 0, oid: mine.length === 1 ? mine[0]! : null }
  })
}

/** A message as the stash list shows it, on one line. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Puts a stash dropped by mistake back on the list, at its top: Git has no way to put it anywhere else. */
async function putBack(dir: string, oid: string): Promise<string> {
  const subject = (await git(dir, ['log', '--max-count=1', '--format=%s', oid, '--'])).trim()
  for (let tries = 1; ; tries++) {
    try {
      await git(dir, ['stash', 'store', '--message', subject, oid])
      return subject.replace(/^(?:WIP on|On) [^:]+: ?/, '')
    } catch {
      // the commit itself is still there: named, it can be put back by hand
      if (tries >= STORE_TRIES) throw new Error(t('git.stashNotPutBack', subject, oid))
      await new Promise((next) => setTimeout(next, STORE_WAIT_MS))
    }
  }
}

const dropAt = (dir: string, ref: string) => git(dir, ['stash', 'drop', ref], { env: ENGLISH })

/**
 * Drops the stash with this commit and no other. Git takes only its place in the list, which a git
 * command outside the panel can move between reading it and dropping it. Git then says which commit
 * it dropped: a wrong one goes back on the list, at its top, and the drop starts over. Answers the
 * stashes that moved so. An answer that does not say is never taken for success.
 */
async function dropNow(dir: string, oid: string, list: Lister, drop: typeof dropAt): Promise<string[]> {
  const moved: string[] = []
  let failure: unknown = null
  for (let tries = 0; tries < DROP_TRIES; tries++) {
    const before = await list(dir)
    const entry = before.find((each) => each.oid === oid)
    if (!entry) throw new Error(t('git.noSuchStash'))
    let said: string
    try {
      said = await drop(dir, entry.ref)
    } catch (error) {
      // the place is gone, as when earlier ones were dropped meanwhile: it is looked up again
      failure = error
      continue
    }
    const dropped = /\(([0-9a-f]{40,64})\)/.exec(said)?.[1]
    if (dropped === oid) return moved
    if (dropped) {
      moved.push(await putBack(dir, dropped))
      continue
    }
    const after = new Set((await listStashes(dir)).map((each) => each.oid))
    const gone = before.filter((each) => !after.has(each.oid))
    if (gone.length === 1 && gone[0]!.oid === oid) return moved
    throw new Error(t('git.stashUnclear'))
  }
  throw failure ?? new Error(t('git.stashBusy'))
}

const droppedText = (done: string, moved: string[]) =>
  moved.length > 0 ? `${done}. ${t('git.stashMoved', names([...new Set(moved)]))}` : done

/** Drops the stash with this commit; what the panel says of it. */
export const dropStash = (dir: string, oid: string, list: Lister = listStashes, drop = dropAt): Promise<string> =>
  inStashTurn(dir, async () => droppedText(t('git.stashDropped'), await dropNow(dir, oid, list, drop)))

/**
 * Applies the stash with this commit, what was staged staged again, and drops it once all of it is
 * back. In every other case it stays on the list: when applying it left conflicts, and when its staged
 * part no longer fits, as the files alone do not hold what was staged.
 */
export function popStash(dir: string, oid: string, list: Lister = listStashes): Promise<string> {
  return inStashTurn(dir, async () => {
    if (!(await list(dir)).some((each) => each.oid === oid)) throw new Error(t('git.noSuchStash'))
    /** Whether it went in whole; false when Git asks to try without the staged part. */
    const apply = async (...flags: string[]): Promise<boolean> => {
      let stderr = ''
      try {
        await git(dir, ['stash', 'apply', ...flags, oid], { env: ENGLISH }, (text) => (stderr = text))
        return true
      } catch (error) {
        if (flags.length > 0 && /try without --index/i.test(stderr)) return false
        const conflicts = (await readStatus(dir)).changes.some((change) => change.area === 'conflict')
        throw conflicts ? new Error(t('git.stashConflicts')) : error
      }
    }
    if (await apply('--index')) return droppedText(t('git.stashApplied'), await dropNow(dir, oid, list, dropAt))
    await apply()
    return t('git.stashAppliedKept')
  })
}
