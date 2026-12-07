// Every other branch of the repository against the branch the shown folder is on (main, usually):
// what each one has committed and its worktree has not, and merging the picked ones into it. A
// merge is dry-run first with `git merge-tree`, which writes no ref and touches no worktree; the
// real one moves the base by one fast-forward to the merge commits the dry run built, so one reset
// takes it all back. Nothing is ever pushed, and uncommitted work is never merged.
import { names, t } from '../i18n.ts'
import type {
  BranchDetail,
  BranchOverview,
  BranchOwner,
  BranchSummary,
  BranchWorktree,
  CommitFile,
  CommitRow,
  DiffPage,
  MergedWorktree,
  MergePlan,
  MergeStep,
  MergeUndo
} from '../protocol.ts'
import { eachLimited } from './cache.ts'
import { worktreesOf } from './cleanup.ts'
import { DIFF_BUFFER, diffOf, inTurn, lineCounts, onARemote, readStatus, type Status } from './changes.ts'
import { gitReason, run } from './exec.ts'
import { blockedBetween, fastForward } from './fast-forward.ts'
import { MAX_COMMIT_FILES, parseLog, parseNameStatus, withCounts, withStats } from './history.ts'
import { diffCache, pageOf, parseNumstat, totalOf } from './stats.ts'
import { samePath } from './workspace.ts'

/** Branches the overview lists at most, the newest first. */
export const MAX_BRANCHES = 40
/** Commits a branch or a merge step lists at most. */
export const MAX_BRANCH_COMMITS = 50

const FIELD = '\x1f'
const LOG_FORMAT = ['%H', '%h', '%an', '%aI', '%s'].join('%x1f')

function git(
  dir: string,
  args: string[],
  options: { okExitCodes?: number[]; maxBuffer?: number; timeoutMs?: number } = {}
) {
  return run('git', ['--no-optional-locks', '-C', dir, ...args], { timeoutMs: 30_000, reason: gitReason, ...options })
}

export type LocalRef = { name: string; tip: string; date: string | null; subject: string; worktree: string | null }

/** Reads `for-each-ref` with the fields below, split by US. */
export function parseRefs(out: string): LocalRef[] {
  return out
    .split(/\r?\n/)
    .filter((line) => line.includes(FIELD))
    .map((line) => {
      const [name = '', tip = '', date = '', subject = '', worktree = ''] = line.split(FIELD)
      return { name, tip, date: date || null, subject, worktree: worktree || null }
    })
    .filter((ref) => ref.name && ref.tip)
}

/** The repository's local branches, the newest commit first, with the worktree each is checked out in. */
export async function localRefs(dir: string): Promise<LocalRef[]> {
  const format = ['%(refname:short)', '%(objectname)', '%(committerdate:iso-strict)', '%(subject)', '%(worktreepath)']
  const out = await git(dir, ['for-each-ref', '--sort=-committerdate', `--format=${format.join('%1f')}`, 'refs/heads/'])
  return parseRefs(out)
}

/** The branch a request names, as one of the repository's local branches: never an option, a range or a path. */
async function refNamed(dir: string, name: string): Promise<LocalRef> {
  const ref = (await localRefs(dir)).find((each) => each.name === name)
  if (!ref) throw new Error(t('git.noSuchBranch', name))
  return ref
}

/** The branch the shown folder is on: the base every other branch is compared with and merged into. */
export async function baseOf(dir: string): Promise<{ status: Status; base: string; head: string }> {
  const status = await readStatus(dir)
  if (!status.branch || status.unborn) throw new Error(t('branches.noBase'))
  const head = (await git(dir, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim()
  return { status, base: status.branch, head }
}

/** `rev-list --left-right --count A...B`: commits only on A, then only on B. */
export function parseLeftRight(out: string): { left: number; right: number } {
  const [left = '0', right = '0'] = out.trim().split(/\s+/)
  return { left: Number(left) || 0, right: Number(right) || 0 }
}

/** Where a folder stands as a worktree of a branch: its uncommitted files and their lines. */
async function worktreeOf(dir: string, name: string): Promise<BranchWorktree | null> {
  try {
    const status = await readStatus(dir)
    const counted = await lineCounts(dir, status.changes)
    return { dir, name, changes: new Set(status.changes.map((change) => change.path)).size, ...totalOf(counted) }
  } catch {
    return null
  }
}

export type Lookups = {
  /** The bot work a worktree belongs to, if any. */
  ownerOf: (dir: string) => Promise<BranchOwner | null>
  /** The worktree's name in Orca's sidebar, else its folder's name. */
  nameOf: (dir: string) => Promise<string>
}

/**
 * Every local branch beside the base, as it stands against it: the commits it has and lacks, the
 * lines merging it would bring, and its worktree's uncommitted changes. A branch with nothing to
 * bring and nothing uncommitted is counted, not listed.
 */
export async function branchOverview(dir: string, lookups: Lookups): Promise<BranchOverview> {
  const { base, head } = await baseOf(dir)
  const here = await samePath(dir)
  const refs = (await localRefs(dir)).filter((ref) => ref.name !== base)
  const rows: (BranchSummary | null)[] = refs.map(() => null)
  await eachLimited(
    refs.map((ref, index) => ({ ref, index })),
    4,
    async ({ ref, index }) => {
      const [counts, numbers, worktreeDir] = await Promise.all([
        git(dir, ['rev-list', '--left-right', '--count', `${head}...${ref.tip}`]).then(parseLeftRight),
        git(dir, ['diff', '--numstat', '-z', '--no-color', '--no-ext-diff', `${head}...${ref.tip}`]).then(parseNumstat),
        ref.worktree && (await samePath(ref.worktree)) !== here ? Promise.resolve(ref.worktree) : Promise.resolve(null)
      ])
      const [worktree, owner] = worktreeDir
        ? await Promise.all([
            lookups.nameOf(worktreeDir).then((name) => worktreeOf(worktreeDir, name)),
            lookups.ownerOf(worktreeDir).catch(() => null)
          ])
        : [null, null]
      rows[index] = {
        name: ref.name,
        tip: ref.tip,
        ahead: counts.right,
        behind: counts.left,
        ...totalOf([...numbers.values()]),
        files: numbers.size,
        date: ref.date,
        subject: ref.subject,
        worktree,
        owner
      }
    }
  )
  const listed = rows.filter((row): row is BranchSummary => row !== null)
  const worth = listed.filter((row) => row.ahead > 0 || (row.worktree?.changes ?? 0) > 0)
  const merged = listed.filter((row) => !worth.includes(row))
  const own = (await worktreesOf(dir).catch(() => []))[0]
  const checkout = own ? await samePath(own.dir) : null
  const mergedWorktrees: MergedWorktree[] = []
  for (const { name: branch, worktree } of merged)
    if (worktree && checkout && (await samePath(worktree.dir)) !== checkout)
      mergedWorktrees.push({ branch, dir: worktree.dir, name: worktree.name })
  return {
    base,
    baseHead: head,
    branches: worth.slice(0, MAX_BRANCHES),
    merged: merged.length,
    mergedWorktrees,
    truncated: worth.length > MAX_BRANCHES
  }
}

async function log(dir: string, range: string[], max: number): Promise<CommitRow[]> {
  const out = await git(dir, ['log', '-z', `--format=${LOG_FORMAT}`, `--max-count=${max}`, ...range, '--'])
  return parseLog(out)
}

/** The files a diff between two commits changes, with their lines; `...` compares from where B left A. */
export async function filesBetween(dir: string, range: string): Promise<{ files: CommitFile[]; truncated: boolean }> {
  const flags = ['-z', '-M', '--no-color', '--no-ext-diff', range]
  const [names, numbers] = await Promise.all([
    git(dir, ['diff', '--name-status', ...flags]),
    git(dir, ['diff', '--numstat', ...flags]).catch(() => '')
  ])
  return withCounts(parseNameStatus(names, MAX_COMMIT_FILES), parseNumstat(numbers))
}

/** One branch opened: its commits not on the base, its files against the base, and its worktree's uncommitted changes. */
export async function branchDetail(dir: string, name: string): Promise<BranchDetail> {
  const { head } = await baseOf(dir)
  const ref = await refNamed(dir, name)
  const here = await samePath(dir)
  const worktree = ref.worktree && (await samePath(ref.worktree)) !== here ? ref.worktree : null
  const [commits, files, uncommitted] = await Promise.all([
    log(dir, [`${head}..${ref.tip}`], MAX_BRANCH_COMMITS + 1),
    filesBetween(dir, `${head}...${ref.tip}`),
    worktree
      ? readStatus(worktree)
          .then((status) => lineCounts(worktree, status.changes))
          .catch(() => [])
      : Promise.resolve(null)
  ])
  return {
    name,
    commits: await withStats(dir, commits.slice(0, MAX_BRANCH_COMMITS)),
    commitsMore: commits.length > MAX_BRANCH_COMMITS,
    files: files.files,
    filesTruncated: files.truncated,
    uncommitted,
    worktree
  }
}

const diffs = diffCache()

/** One file of a branch against the base, from where the branch left it; the path must be one the branch changed. */
export async function branchFileDiff(dir: string, name: string, path: string, offset = 0): Promise<DiffPage> {
  const { head } = await baseOf(dir)
  const ref = await refNamed(dir, name)
  return rangeFileDiff(dir, `${head}...${ref.tip}`, path, offset)
}

/** One file of a range of commits; the path must be one the range changed. */
export async function rangeFileDiff(dir: string, range: string, path: string, offset = 0): Promise<DiffPage> {
  const file = (await filesBetween(dir, range)).files.find((each) => each.path === path)
  if (!file) throw new Error(t('git.noSuchChange', path))
  const paths = file.from ? [file.from, file.path] : [file.path]
  const out = await diffs(`${dir}|${range}|${path}`, offset, () =>
    git(dir, ['--literal-pathspecs', 'diff', '-M', '--no-color', '--no-ext-diff', range, '--', ...paths], {
      maxBuffer: DIFF_BUFFER
    })
  )
  return pageOf(out, offset)
}

/** One uncommitted change in the worktree a branch is checked out in. */
export async function branchWorktreeDiff(
  dir: string,
  name: string,
  area: Parameters<typeof diffOf>[1],
  path: string,
  offset = 0
): Promise<DiffPage> {
  const ref = await refNamed(dir, name)
  if (!ref.worktree) throw new Error(t('branches.noWorktree', name))
  return diffOf(ref.worktree, area, path, offset)
}

/**
 * Reads `git merge-tree --write-tree --name-only -z`: the tree, then the conflicted paths up to an
 * empty field, then Git's messages. A clean merge prints the tree alone; some conflicts (a folder
 * renamed two ways) list no path, so anything after the tree means it is not clean.
 */
export function parseMergeTree(out: string): { tree: string; conflicts: string[]; clean: boolean } {
  const fields = out.split('\0')
  const tree = (fields[0] ?? '').trim()
  const conflicts: string[] = []
  for (const field of fields.slice(1)) {
    if (field === '') break
    if (!conflicts.includes(field)) conflicts.push(field)
  }
  const clean = /^[0-9a-f]{40,64}$/.test(tree) && fields.slice(1).every((field) => field.trim() === '')
  if (conflicts.length > 0 || clean) return { tree, conflicts, clean }
  // no path listed: Git's messages name some, each as a count, that many paths, its kind and its words
  for (let at = 2; at < fields.length;) {
    const count = Number(fields[at])
    if (!Number.isInteger(count) || fields[at] === '') break
    const kind = fields[at + 1 + count] ?? ''
    if (kind.startsWith('CONFLICT'))
      for (const path of fields.slice(at + 1, at + 1 + count)) if (!conflicts.includes(path)) conflicts.push(path)
    at += count + 3
  }
  return { tree, conflicts, clean }
}

type Simulated = {
  branch: string
  tip: string
  outcome: MergeStep['outcome']
  conflicts: string[]
  before: string
  after: string
}

/**
 * Merges each branch, in order, onto what the previous ones made, without touching a ref or a
 * worktree: `merge-tree` writes the merged tree and `commit-tree` a merge commit over it. A branch
 * already in the base is `merged`, one that conflicts is skipped and the next goes on without it.
 */
export async function simulate(
  dir: string,
  head: string,
  tips: { branch: string; tip: string; message?: string }[]
): Promise<{ steps: Simulated[]; final: string }> {
  let running = head
  const steps: Simulated[] = []
  for (const { branch, tip, message } of tips) {
    // exit 1 means "not an ancestor": anything else failing reads the same, and merge-tree says why next
    const ancestor = await run('git', ['--no-optional-locks', '-C', dir, 'merge-base', '--is-ancestor', tip, running], {
      timeoutMs: 15_000
    }).then(
      () => true,
      () => false
    )
    if (ancestor) {
      steps.push({ branch, tip, outcome: 'merged', conflicts: [], before: running, after: running })
      continue
    }
    const out = await git(dir, ['merge-tree', '--write-tree', '--name-only', '-z', running, tip], {
      okExitCodes: [1],
      timeoutMs: 60_000
    })
    const { tree, conflicts, clean } = parseMergeTree(out)
    if (!clean) {
      steps.push({ branch, tip, outcome: 'conflict', conflicts, before: running, after: running })
      continue
    }
    const commit = (
      await git(dir, ['commit-tree', tree, '-p', running, '-p', tip, '-m', message ?? `Merge branch '${branch}'`])
    ).trim()
    steps.push({ branch, tip, outcome: 'merge', conflicts: [], before: running, after: commit })
    running = commit
  }
  return { steps, final: running }
}

/** Why the base cannot take a merge now: tracked files changed or a merge or rebase under way. */
export function blockedBy(status: Status): string | null {
  if (status.changes.some((change) => change.area === 'conflict')) return t('git.resolveFirst')
  if (status.changes.some((change) => change.area === 'staged' || change.area === 'unstaged'))
    return t('merge.dirtyBase', status.branch ?? '')
  return null
}

/** The branches a request names, each once, in its order, the base left out. */
async function tipsOf(dir: string, base: string, names: string[]): Promise<{ branch: string; tip: string }[]> {
  const refs = await localRefs(dir)
  const seen = new Set<string>()
  const tips: { branch: string; tip: string }[] = []
  for (const name of names) {
    if (name === base || seen.has(name)) continue
    seen.add(name)
    const ref = refs.find((each) => each.name === name)
    if (!ref) throw new Error(t('git.noSuchBranch', name))
    tips.push({ branch: name, tip: ref.tip })
  }
  if (tips.length === 0) throw new Error(t('merge.noneChosen'))
  return tips
}

/** The merge preview: each branch's commits and files as merging it would bring them, conflicts found first. Nothing is written. */
export async function planMerge(dir: string, names: string[]): Promise<MergePlan> {
  const { status, base, head } = await baseOf(dir)
  const tips = await tipsOf(dir, base, names)
  const { steps, final } = await simulate(dir, head, tips)
  const refs = await localRefs(dir)
  const here = await samePath(dir)
  const detailed: MergeStep[] = []
  for (const step of steps) {
    const [commits, count, files] = await Promise.all([
      step.outcome === 'merged' ? [] : log(dir, [`${step.before}..${step.tip}`], MAX_BRANCH_COMMITS),
      step.outcome === 'merged'
        ? '0'
        : git(dir, ['rev-list', '--count', `${step.before}..${step.tip}`]).catch(() => '0'),
      step.outcome === 'merge'
        ? filesBetween(dir, `${step.before}..${step.after}`).then((list) => list.files)
        : step.outcome === 'conflict'
          ? filesBetween(dir, `${step.before}...${step.tip}`).then((list) => list.files)
          : []
    ])
    detailed.push({
      branch: step.branch,
      tip: step.tip,
      outcome: step.outcome,
      conflicts: step.conflicts,
      commits: await withStats(dir, commits),
      commitCount: Number(String(count).trim()) || commits.length,
      files,
      ...totalOf(files)
    })
  }
  const uncommitted: MergePlan['uncommitted'] = []
  for (const tip of tips) {
    const ref = refs.find((each) => each.name === tip.branch)
    if (!ref?.worktree || (await samePath(ref.worktree)) === here) continue
    const changes = await readStatus(ref.worktree).then(
      (each) => new Set(each.changes.map((change) => change.path)).size,
      () => 0
    )
    if (changes > 0) uncommitted.push({ branch: tip.branch, worktree: ref.worktree, changes })
  }
  return {
    base,
    baseHead: head,
    steps: detailed,
    uncommitted,
    blocked: blockedBy(status) ?? (await blockedBetween(dir, head, final))
  }
}

/**
 * Merges the branches the preview showed into the base, if neither moved since: the base
 * fast-forwards to the merge commits the dry run built, in one step. A conflicting branch is
 * skipped. Nothing is pushed.
 */
export function runMerge(
  dir: string,
  baseHead: string,
  tips: { branch: string; tip: string }[]
): Promise<{ message: string; undo: MergeUndo | null }> {
  return inTurn(dir, () => mergeNow(dir, baseHead, tips))
}

async function mergeNow(
  dir: string,
  baseHead: string,
  tips: { branch: string; tip: string }[]
): Promise<{ message: string; undo: MergeUndo | null }> {
  const { status, base, head } = await baseOf(dir)
  const blocked = blockedBy(status)
  if (blocked) throw new Error(blocked)
  if (head !== baseHead) throw new Error(t('merge.moved', base))
  const now = await tipsOf(
    dir,
    base,
    tips.map((each) => each.branch)
  )
  for (const each of tips) {
    if (now.find((tip) => tip.branch === each.branch)?.tip !== each.tip) throw new Error(t('merge.moved', each.branch))
  }
  const { steps, final } = await simulate(dir, head, now)
  const merged = steps.filter((step) => step.outcome === 'merge').map((step) => step.branch)
  const skipped = steps.filter((step) => step.outcome === 'conflict').map((step) => step.branch)
  if (final === head) {
    return { message: skipped.length > 0 ? t('merge.allConflict', names(skipped)) : t('merge.nothing'), undo: null }
  }
  // the base moves to what the dry run built, in one fast-forward: its worktree updates as a pull would
  await fastForward(dir, head, final)
  const undo: MergeUndo = { base, before: head, after: final, merged, at: Date.now() }
  const message =
    skipped.length > 0
      ? t('merge.doneSkipped', names(merged), base, names(skipped))
      : t('merge.done', names(merged), base)
  return { message, undo }
}

/** Whether the last merge can still be taken back: the base is still where the merge left it, and nothing of it was pushed. */
export async function undoable(dir: string, undo: MergeUndo | null): Promise<boolean> {
  if (!undo) return false
  const status = await readStatus(dir).catch(() => null)
  if (!status || status.branch !== undo.base) return false
  const head = await git(dir, ['rev-parse', '--verify', 'HEAD^{commit}']).then(
    (out) => out.trim(),
    () => null
  )
  return head === undo.after && !(await onARemote(dir, undo.after))
}

/** Takes the last merge back: the base returns to where it was, keeping any uncommitted change, refused once pushed. */
export function undoMerge(dir: string, undo: MergeUndo): Promise<string> {
  return inTurn(dir, async () => {
    if (await onARemote(dir, undo.after)) throw new Error(t('merge.undoPushed'))
    if (!(await undoable(dir, undo))) throw new Error(t('merge.undoMoved', undo.base))
    await git(dir, ['reset', '--keep', undo.before])
    return t('merge.undone', undo.base)
  })
}
