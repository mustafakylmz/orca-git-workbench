// Sync: brings a branch and its upstream together. While only one side has new commits it is a
// fast-forward or a push. When both have, no fast-forward exists, so the panel shows what the
// upstream brings and combines the two in one local merge commit once confirmed. Nothing is ever
// rebased, reset, stashed or forced, and combining never pushes.
import { t } from '../i18n.ts'
import type { DiffPage, MergeUndo, SyncOutcome, SyncPlan } from '../protocol.ts'
import { baseOf, blockedBy, filesBetween, parseLeftRight, rangeFileDiff, simulate } from './branches.ts'
import { inTurn, push, readStatus, type Status } from './changes.ts'
import { gitReason, run } from './exec.ts'
import { blockedByUntracked, fastForward } from './fast-forward.ts'

const git = (dir: string, args: string[], timeoutMs = 30_000) =>
  run('git', ['--no-optional-locks', '-C', dir, ...args], { timeoutMs, reason: gitReason })

const fetch = (dir: string) => git(dir, ['fetch', '--quiet'], 120_000)

const upstreamTip = async (dir: string) =>
  (await git(dir, ['rev-parse', '--verify', '--quiet', '@{upstream}^{commit}'])).trim()

/** The merge of the upstream onto the branch, as a dry run: no ref and no file changes. */
const tryCombining = async (dir: string, head: string, upstream: string, tip: string) => {
  const message = `Merge remote-tracking branch '${upstream}'`
  const { steps, final } = await simulate(dir, head, [{ branch: upstream, tip, message }])
  return { step: steps[0]!, final }
}

/**
 * Pull: fetches and fast-forwards, with the same care as Sync. Both sides having new commits is
 * refused, as a merge is Sync's to preview. The caller holds the folder's turn.
 */
export async function pullUpstream(dir: string): Promise<string> {
  const before = await readStatus(dir)
  if (!before.branch) throw new Error(t('git.detachedPull'))
  if (!before.upstream) throw new Error(t('git.noUpstream', before.branch))
  if (before.unborn) {
    // no commit to fast-forward from yet: Git checks the first one out
    await git(dir, ['pull', '--ff-only', '--no-rebase'], 120_000)
    return t('git.pulled', before.upstream)
  }
  await fetch(dir)
  const { status, base, head } = await baseOf(dir)
  if (base !== before.branch || status.upstream !== before.upstream) throw new Error(t('merge.moved', before.branch))
  if (status.ahead > 0 && status.behind > 0) throw new Error(t('git.explainDiverged'))
  if (status.behind > 0) await fastForward(dir, head, await upstreamTip(dir))
  return t('git.pulled', before.upstream)
}

/**
 * Fetches, then does what is left: pushes when only this side has commits, fast-forwards when only
 * the upstream has, and answers a preview, changing nothing, when both have.
 */
export function startSync(dir: string): Promise<SyncOutcome> {
  return inTurn(dir, async () => {
    const before = await readStatus(dir)
    if (!before.branch) throw new Error(t('git.detachedPush'))
    // a branch without upstream has nothing to bring in: syncing it publishes it
    if (!before.upstream) return { status: 'done', message: await push(dir, before) }
    await fetch(dir)
    const { status, base, head } = await baseOf(dir)
    if (base !== before.branch || !status.upstream) throw new Error(t('sync.moved', before.branch))
    const { upstream } = status
    if (status.ahead > 0 && status.behind > 0)
      return { status: 'preview', plan: await planSync(dir, status, base, head, upstream) }
    if (status.behind > 0) {
      await fastForward(dir, head, await upstreamTip(dir))
      return { status: 'done', message: t('git.pulled', upstream) }
    }
    if (status.ahead === 0) return { status: 'done', message: t('changes.upToDateWith', upstream) }
    // the click meant to look at the upstream's commits first: with none left, pushing stays its own click
    if (before.behind > 0) return { status: 'done', message: t('sync.nothingNew', upstream) }
    return { status: 'done', message: await push(dir, status) }
  })
}

async function planSync(dir: string, status: Status, base: string, head: string, upstream: string): Promise<SyncPlan> {
  const tip = await upstreamTip(dir)
  const range = `${head}...${tip}`
  const [{ step, final }, counts, listed] = await Promise.all([
    tryCombining(dir, head, upstream, tip),
    git(dir, ['rev-list', '--left-right', '--count', range]).then(parseLeftRight),
    filesBetween(dir, range)
  ])
  const fileCount = listed.truncated
    ? (await git(dir, ['diff', '--name-only', '-z', '-M', '--no-ext-diff', range])).split('\0').filter(Boolean).length
    : listed.files.length
  return {
    base,
    baseHead: head,
    upstream,
    tip,
    mine: counts.left,
    theirs: counts.right,
    files: listed.files,
    fileCount,
    conflict: step.outcome === 'conflict',
    conflicts: step.conflicts,
    blocked: blockedBy(status) ?? (await blockedByUntracked(dir, head, final))
  }
}

/**
 * Combines what the preview showed, as one merge commit on this machine. The remote is asked again
 * first: when either side moved since, or a tracked file changed, nothing happens.
 */
export function combine(
  dir: string,
  shown: Pick<SyncPlan, 'base' | 'baseHead' | 'upstream' | 'tip'>
): Promise<{ undo: MergeUndo }> {
  return inTurn(dir, async () => {
    await fetch(dir)
    const { status, base, head } = await baseOf(dir)
    if (base !== shown.base || head !== shown.baseHead) throw new Error(t('sync.moved', shown.base))
    if (status.upstream !== shown.upstream || (await upstreamTip(dir)) !== shown.tip)
      throw new Error(t('sync.moved', shown.upstream))
    const blocked = blockedBy(status)
    if (blocked) throw new Error(blocked)
    const { step, final } = await tryCombining(dir, head, shown.upstream, shown.tip)
    if (step.outcome === 'conflict') throw new Error(t('sync.conflictNext', shown.upstream, base))
    await fastForward(dir, head, final)
    return { undo: { base, before: head, after: final, merged: [shown.upstream], at: Date.now() } }
  })
}

/** What the upstream changed in one file since the two sides parted, while it is still the commit the preview showed. */
export async function syncFileDiff(dir: string, tip: string, path: string, offset = 0): Promise<DiffPage> {
  const { status, head } = await baseOf(dir)
  if ((await upstreamTip(dir)) !== tip) throw new Error(t('sync.moved', status.upstream ?? ''))
  return rangeFileDiff(dir, `${head}...${tip}`, path, offset)
}
