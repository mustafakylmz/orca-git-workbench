// The branch's commits around its upstream, as Orca's Source Control graph marks them: outgoing ones
// not pushed yet, incoming ones not pulled yet, and the recent ones before them. Each opens to its
// files and each file to its diff, read from the commit itself, never from the working tree.
import { t } from '../i18n.ts'
import type { BranchCommits, CommitFile, CommitRow, DiffPage } from '../protocol.ts'
import { gitReason, run } from './exec.ts'
import { DIFF_BUFFER, type Status } from './changes.ts'
import { diffCache, pageOf, parseNumstat } from './stats.ts'

/** Commits a list shows at most: the rest are counted, not drawn. */
export const MAX_COMMITS = 50
/** Recent commits shown below the outgoing ones, so committed work stays in sight once pushed. */
export const RECENT_COMMITS = 10
/** Files a commit lists at most. */
export const MAX_COMMIT_FILES = 1_000

const FIELD = '\x1f'
const LOG_FORMAT = ['%H', '%h', '%an', '%aI', '%s'].join('%x1f')

function git(dir: string, args: string[], okExitCodes?: number[], maxBuffer?: number) {
  return run('git', ['--no-optional-locks', '-C', dir, ...args], {
    timeoutMs: 30_000,
    reason: gitReason,
    ...(okExitCodes ? { okExitCodes } : {}),
    ...(maxBuffer ? { maxBuffer } : {})
  })
}

/** Reads `git log --format=%x1e%H --shortstat`: each commit's files, insertions and deletions. */
export function parseShortstat(out: string): Map<string, { files: number; added: number; removed: number }> {
  const stats = new Map<string, { files: number; added: number; removed: number }>()
  for (const record of out.split('\x1e')) {
    const [oid = '', ...rest] = record.trim().split(/\r?\n/)
    if (!/^[0-9a-f]{7,64}$/i.test(oid.trim())) continue
    const line = rest.join(' ')
    const number = (pattern: RegExp) => Number(pattern.exec(line)?.[1] ?? 0)
    stats.set(oid.trim(), {
      files: number(/(\d+) files? changed/),
      added: number(/(\d+) insertions?\(\+\)/),
      removed: number(/(\d+) deletions?\(-\)/)
    })
  }
  return stats
}

/** Adds each commit's line and file counts against its first parent; a failed count leaves them out. */
export async function withStats(dir: string, commits: CommitRow[]): Promise<CommitRow[]> {
  if (commits.length === 0) return commits
  const out = await git(dir, [
    'log',
    '--no-walk=unsorted',
    '--diff-merges=first-parent',
    '--format=%x1e%H',
    '--shortstat',
    ...commits.map((commit) => commit.oid),
    '--'
  ]).catch(() => '')
  const stats = parseShortstat(out)
  return commits.map((commit) => ({ ...commit, ...stats.get(commit.oid) }))
}

/** Reads `git log -z --format=<LOG_FORMAT>`: one record per commit, fields split by US. */
export function parseLog(out: string): CommitRow[] {
  return out
    .split('\0')
    .map((record) => record.replace(/^\r?\n/, ''))
    .filter((record) => record.includes(FIELD))
    .map((record) => {
      const [oid = '', short = '', author = '', date = '', ...subject] = record.split(FIELD)
      return { oid, short, author, date, subject: subject.join(FIELD) }
    })
}

/** Reads `--name-status -z`: a rename or copy carries the path it came from before its new one. */
export function parseNameStatus(out: string, max = MAX_COMMIT_FILES): { files: CommitFile[]; truncated: boolean } {
  const fields = out.split('\0')
  const files: CommitFile[] = []
  let truncated = false
  for (let i = 0; i < fields.length; i++) {
    const code = fields[i]!.trim()
    if (!/^[ACDMRTUX]\d*$/.test(code)) continue
    const letter = code[0]!
    const twoPaths = letter === 'R' || letter === 'C'
    const from = twoPaths ? (fields[++i] ?? null) : null
    const path = fields[++i] ?? ''
    if (!path) continue
    if (files.length >= max) {
      truncated = true
      continue
    }
    files.push({ path, from, status: letter })
  }
  return { files, truncated }
}

/** A revision the panel sends back: only a full or abbreviated object name, never an option or a range. */
export function isObjectName(oid: string): boolean {
  return /^[0-9a-f]{7,64}$/i.test(oid)
}

async function log(dir: string, range: string[], max: number): Promise<CommitRow[]> {
  const out = await git(dir, ['log', '-z', `--format=${LOG_FORMAT}`, `--max-count=${max + 1}`, ...range, '--'])
  return parseLog(out)
}

/**
 * Outgoing: on HEAD but not its upstream, or with no upstream on no remote at all. Incoming: on the
 * upstream but not HEAD, as the last fetch left it. Recent: HEAD's newest commits past the outgoing ones.
 */
export async function branchCommits(dir: string, status: Status): Promise<BranchCommits> {
  const empty: BranchCommits = {
    outgoing: [],
    incoming: [],
    recent: [],
    outgoingMore: false,
    incomingMore: false,
    against: null
  }
  if (status.unborn) return empty
  // an upstream whose branch was deleted on the remote is no upstream to count against
  const against =
    status.upstream &&
    (await git(dir, ['rev-parse', '--verify', '--quiet', `${status.upstream}^{commit}`]).then(
      () => true,
      () => false
    ))
      ? status.upstream
      : null
  const [outgoing, incoming] = await Promise.all([
    log(dir, against ? [`${against}..HEAD`] : ['HEAD', '--not', '--remotes'], MAX_COMMITS),
    against ? log(dir, [`HEAD..${against}`], MAX_COMMITS) : Promise.resolve([])
  ])
  const outgoingMore = outgoing.length > MAX_COMMITS
  const shownOutgoing = outgoing.slice(0, MAX_COMMITS)
  const seen = new Set(shownOutgoing.map((commit) => commit.oid))
  // past a cut-off outgoing list the next commits would still be outgoing: none are called recent
  const recent = outgoingMore
    ? []
    : (await log(dir, ['HEAD'], RECENT_COMMITS + shownOutgoing.length))
        .filter((commit) => !seen.has(commit.oid))
        .slice(0, RECENT_COMMITS)
  const [withOutgoing, withIncoming, withRecent] = await Promise.all([
    withStats(dir, shownOutgoing),
    withStats(dir, incoming.slice(0, MAX_COMMITS)),
    withStats(dir, recent)
  ])
  return {
    outgoing: withOutgoing,
    incoming: withIncoming,
    recent: withRecent,
    outgoingMore,
    incomingMore: incoming.length > MAX_COMMITS,
    against
  }
}

/** The first parent a commit is compared with, or null for a root commit. */
async function firstParent(dir: string, oid: string): Promise<string | null> {
  const out = await git(dir, ['rev-list', '--parents', '-n', '1', oid, '--'])
  const [, parent] = out.trim().split(/\s+/)
  return parent ?? null
}

async function commitArgs(dir: string, oid: string): Promise<string[]> {
  if (!isObjectName(oid)) throw new Error(t('git.noSuchCommit', oid))
  const parent = await firstParent(dir, oid).catch(() => {
    throw new Error(t('git.noSuchCommit', oid))
  })
  // a merge shows what it brought onto its first parent, as Orca's commit list does
  return parent ? ['diff', parent, oid] : ['diff-tree', '--root', '--no-commit-id', '-r', oid]
}

/** The files one commit changed. */
export async function commitFiles(dir: string, oid: string): Promise<{ files: CommitFile[]; truncated: boolean }> {
  const base = await commitArgs(dir, oid)
  const flags = ['-z', '-M', '--no-color', '--no-ext-diff']
  const [names, numbers] = await Promise.all([
    git(dir, [...base, ...flags, '--name-status']),
    git(dir, [...base, ...flags, '--numstat']).catch(() => '')
  ])
  return withCounts(parseNameStatus(names), parseNumstat(numbers))
}

/** The paths a commit changed, those past the list's limit included. */
export async function commitPaths(dir: string, oid: string): Promise<string[]> {
  const out = await git(dir, [...(await commitArgs(dir, oid)), '-z', '-M', '--no-ext-diff', '--name-only'])
  return out.split('\x00').filter(Boolean)
}

/** Puts each file's counts beside it. */
export function withCounts<T extends { files: CommitFile[] }>(
  list: T,
  counts: Map<string, { added: number | null; removed: number | null }>
): T {
  return { ...list, files: list.files.map((file) => ({ ...file, ...counts.get(file.path) })) }
}

const diffs = diffCache()

/** One file's diff in one commit; the path must be one the commit lists. */
export async function commitFileDiff(dir: string, oid: string, path: string, offset = 0): Promise<DiffPage> {
  const { files } = await commitFiles(dir, oid)
  const file = files.find((each) => each.path === path)
  if (!file) throw new Error(t('git.noSuchChange', path))
  const base = await commitArgs(dir, oid)
  const paths = file.from ? [file.from, file.path] : [file.path]
  const out = await diffs(`${dir}|${oid}|${path}`, offset, () =>
    git(
      dir,
      ['--literal-pathspecs', ...base, '-M', '-p', '--no-color', '--no-ext-diff', '--', ...paths],
      undefined,
      DIFF_BUFFER
    )
  )
  return pageOf(out, offset)
}
