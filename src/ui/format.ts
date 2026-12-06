import { parts as joined, t } from '../i18n'
import type { CheckStatus, InboxItem, LinkedItem, MergeMethod, PullRequest } from '../protocol'

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'done'

export function errorText(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message)
  return String(error)
}

const UNITS: [number, 'year' | 'month' | 'week' | 'day' | 'hour' | 'minute'][] = [
  [365 * 24 * 3600, 'year'],
  [30 * 24 * 3600, 'month'],
  [7 * 24 * 3600, 'week'],
  [24 * 3600, 'day'],
  [3600, 'hour'],
  [60, 'minute']
]

/** "3 hours ago", read again on every render the panel's polling causes. */
export function ago(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, (now - new Date(iso).getTime()) / 1000)
  for (const [size, unit] of UNITS) {
    const count = Math.floor(seconds / size)
    if (count >= 1) return t('time.ago', count, unit)
  }
  return t('time.justNow')
}

/** The same in little room, for a list row: "2 min ago". */
export function agoShort(at: number, now = Date.now()): string {
  const seconds = Math.max(0, (now - at) / 1000)
  for (const [size, unit] of UNITS) {
    const count = Math.floor(seconds / size)
    if (count >= 1) return t('time.agoShort', count, unit)
  }
  return t('time.justNow')
}

/** How old the data on screen is: within the minute the seconds matter, since that is the refresh pace. */
export function freshness(at: number, now = Date.now()): string {
  const seconds = Math.floor((now - at) / 1000)
  if (seconds < 5) return t('time.justNow')
  return seconds < 60 ? t('time.secondsAgo', seconds) : ago(new Date(at).toISOString(), now)
}

export function stateOf(pr: Pick<PullRequest, 'state' | 'isDraft'>): { label: string; tone: Tone } {
  if (pr.state === 'MERGED') return { label: t('state.merged'), tone: 'done' }
  if (pr.state === 'CLOSED') return { label: t('state.closed'), tone: 'danger' }
  if (pr.isDraft) return { label: t('state.draft'), tone: 'neutral' }
  return { label: t('state.open'), tone: 'success' }
}

/** The same state as a row writes it, in lower case. */
export function rowStateOf(pr: Pick<PullRequest, 'state' | 'isDraft'>): string {
  if (pr.state === 'MERGED') return t('row.merged')
  if (pr.state === 'CLOSED') return t('row.closed')
  if (pr.isDraft) return t('row.draft')
  return t('row.open')
}

const CHECK_TONE: Record<CheckStatus, Tone> = {
  success: 'success',
  failure: 'danger',
  pending: 'warning',
  queued: 'warning',
  skipped: 'neutral',
  neutral: 'neutral',
  cancelled: 'neutral'
}

export function checkLook(status: CheckStatus): { tone: Tone; label: string } {
  return { tone: CHECK_TONE[status], label: t(`check.${status}`) }
}

export const methodLabel = (method: MergeMethod): string => t('method.label', method)

const REACTIONS = new Set(['LAUGH', 'HOORAY', 'CONFUSED', 'HEART', 'ROCKET', 'EYES'])

/** GitHub's reaction names, spelled out: written artifacts here carry no emoji. */
export function reactionLabel(content: string): string {
  if (content === 'THUMBS_UP') return '+1'
  if (content === 'THUMBS_DOWN') return '-1'
  return REACTIONS.has(content) ? t(`reaction.${content}` as 'reaction.LAUGH') : content
}

const REVIEWS = new Set(['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'DISMISSED'])

export function reviewVerb(state: string): string {
  return t(REVIEWS.has(state) ? (`review.${state}` as 'review.APPROVED') : 'review.COMMENTED')
}

/** The tone of a list row's status dot: what needs action shows first. */
export function rowTone(item: InboxItem): Tone {
  if (item.state === 'MERGED') return 'done'
  if (item.state === 'CLOSED') return 'danger'
  if (item.checks === 'failure') return 'danger'
  if (item.checks === 'pending') return 'warning'
  if (item.isDraft) return 'neutral'
  return 'success'
}

/** A row for what an agent named: where it lives and how it stands, all GitHub was asked about it. */
export function describeLinked(item: LinkedItem): string {
  const state = item.kind === 'pr' ? rowStateOf(item) : item.state === 'OPEN' ? t('row.open') : t('row.closed')
  return joined([`${item.repo.split('/')[1] ?? item.repo}#${item.number}`, state])
}

/** What decides the next move comes first: the row is narrow and its end gets cut. */
export function describeRow(item: InboxItem, showRepo: boolean, now = Date.now()): string {
  const parts = [showRepo ? `${item.repo.split('/')[1] ?? item.repo}#${item.number}` : `#${item.number}`]
  if (item.state === 'MERGED') parts.push(t('row.merged'))
  if (item.state === 'CLOSED' && item.kind === 'pr') parts.push(t('row.closed'))
  if (item.state === 'OPEN' && item.checks === 'failure') parts.push(t('row.checksFailing'))
  if (item.reviewDecision === 'CHANGES_REQUESTED') parts.push(t('row.changesRequested'))
  if (item.reviewDecision === 'APPROVED') parts.push(t('row.approved'))
  if (item.isDraft) parts.push(t('row.draft'))
  parts.push(t('row.by', item.author), ago(item.updatedAt, now))
  if (item.comments) parts.push(t('count.comments', item.comments))
  return joined(parts)
}

/** The lines a group of rows adds and removes; null when none of them was counted. */
export function totals(
  rows: readonly { added?: number | null; removed?: number | null }[]
): { added: number; removed: number } | null {
  let counted = false
  let added = 0
  let removed = 0
  for (const row of rows) {
    if (typeof row.added === 'number') {
      counted = true
      added += row.added
    }
    if (typeof row.removed === 'number') {
      counted = true
      removed += row.removed
    }
  }
  return counted ? { added, removed } : null
}

/** Changed lines past which a list says which one file makes most of them. */
export const MANY_LINES = 500

/**
 * The one file behind most of a large list: more than half of over MANY_LINES changed lines, as a lock
 * file often is. Null when the lines are few or spread out, and for a single file, which says it itself.
 */
export function mostlyOne<T extends { added?: number | null; removed?: number | null }>(rows: readonly T[]): T | null {
  if (rows.length < 2) return null
  const size = (row: T) => (row.added ?? 0) + (row.removed ?? 0)
  const all = rows.reduce((sum, row) => sum + size(row), 0)
  return all > MANY_LINES ? (rows.find((row) => size(row) * 2 > all) ?? null) : null
}
