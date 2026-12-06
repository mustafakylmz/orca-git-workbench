// A stash opened to its files, applied and dropped. Every worktree of the repository shares one list,
// and `stash@{n}` renumbers whenever another agent adds or drops an entry, so a stash is always named
// by its commit. That commit's parents hold the rest of it: the commit it was made on, what was
// staged, and, when there were any, the untracked files.
import { t } from '../i18n.ts'
import type { CommitFile, StashContents, StashFile } from '../protocol.ts'
import { listStashes, readStatus } from './changes.ts'
import { gitReason, run } from './exec.ts'
import { commitFiles, commitPaths } from './history.ts'

/** Times a drop starts over when the list moved under it. */
const DROP_TRIES = 5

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

async function entryOf(dir: string, oid: string, list: Lister): Promise<Entry> {
  const entry = (await list(dir)).find((each) => each.oid === oid)
  if (!entry) throw new Error(t('git.noSuchStash'))
  return entry
}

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
  await entryOf(dir, oid, listStashes)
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
 * Drops the stash with this commit and no other. Git takes only its place in the list, which another
 * worktree can move between reading it and dropping it; Git then says which commit it dropped, so a
 * wrong one goes straight back on the list and the drop starts over.
 */
export async function dropStash(dir: string, oid: string, list: Lister = listStashes): Promise<void> {
  for (let tries = 0; tries < DROP_TRIES; tries++) {
    const { ref } = await entryOf(dir, oid, list)
    const said = await git(dir, ['stash', 'drop', ref])
    const dropped = /\(([0-9a-f]{40,64})\)/.exec(said)?.[1]
    if (!dropped || dropped === oid) return
    const subject = (await git(dir, ['log', '--max-count=1', '--format=%s', dropped, '--'])).trim()
    await git(dir, ['stash', 'store', '--message', subject, dropped])
  }
  throw new Error(t('git.stashBusy'))
}

/**
 * Applies the stash with this commit, what was staged staged again, then drops it. It stays on the
 * list when applying it left conflicts, or when the staged part no longer fits and holds edits the
 * files do not.
 */
export async function popStash(dir: string, oid: string, list: Lister = listStashes): Promise<string> {
  await entryOf(dir, oid, list)
  // Git's own words in English, so its refusal can be read
  const env = { LC_ALL: 'C', LANGUAGE: 'C' }
  const apply = async (...flags: string[]): Promise<string | null> => {
    let stderr = ''
    try {
      await git(dir, ['stash', 'apply', ...flags, oid], { env }, (text) => (stderr = text))
      return null
    } catch (error) {
      if (flags.length > 0 && /try without --index/i.test(stderr)) return stderr
      const conflicts = (await readStatus(dir)).changes.some((change) => change.area === 'conflict')
      throw conflicts ? new Error(t('git.stashConflicts')) : error
    }
  }
  if ((await apply('--index')) !== null) {
    await apply()
    const { staged } = await partsOf(dir, oid)
    const [own, index] = await Promise.all([commitPaths(dir, oid), staged ? commitPaths(dir, staged) : []])
    if (onlyStaged(index, own).size > 0) return t('git.stashAppliedKept')
  }
  await dropStash(dir, oid, list)
  return t('git.stashApplied')
}
