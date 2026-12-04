// The branch's commits around its upstream, as Orca's Source Control graph marks them: outgoing ones
// not pushed yet, incoming ones not pulled yet, and the recent ones before them. Each opens to its
// files and each file to its diff, read from the commit itself, never from the working tree.
import { t } from '../i18n.ts'
import type { BranchCommits, CommitFile, CommitRow } from '../protocol.ts'
import { gitReason, run } from './exec.ts'
import { hunksOf, type Status } from './changes.ts'

/** Commits a list shows at most: the rest are counted, not drawn. */
export const MAX_COMMITS = 50
/** Recent commits shown below the outgoing ones, so committed work stays in sight once pushed. */
export const RECENT_COMMITS = 10
/** Files a commit lists at most. */
export const MAX_COMMIT_FILES = 1_000

const FIELD = '\x1f'
const LOG_FORMAT = ['%H', '%h', '%an', '%aI', '%s'].join('%x1f')

function git(dir: string, args: string[], okExitCodes?: number[]) {
  return run('git', ['--no-optional-locks', '-C', dir, ...args], {
    timeoutMs: 30_000,
    reason: gitReason,
    ...(okExitCodes ? { okExitCodes } : {})
  })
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
  return {
    outgoing: shownOutgoing,
    incoming: incoming.slice(0, MAX_COMMITS),
    recent,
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
  return parseNameStatus(await git(dir, [...base, '-z', '-M', '--name-status', '--no-color', '--no-ext-diff']))
}

/** One file's diff in one commit; the path must be one the commit lists. */
export async function commitFileDiff(
  dir: string,
  oid: string,
  path: string
): Promise<{ patch: string | null; truncated: boolean }> {
  const { files } = await commitFiles(dir, oid)
  const file = files.find((each) => each.path === path)
  if (!file) throw new Error(t('git.noSuchChange', path))
  const base = await commitArgs(dir, oid)
  const paths = file.from ? [file.from, file.path] : [file.path]
  const out = await git(dir, [
    '--literal-pathspecs',
    ...base,
    '-M',
    '-p',
    '--no-color',
    '--no-ext-diff',
    '--',
    ...paths
  ])
  return hunksOf(out)
}
