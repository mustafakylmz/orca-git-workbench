// The pieces the Changes tab shares with its branch view, drawn as Orca's Source Control draws them:
// a file row (type icon, name, folder, line counts, status letter, actions on hover), a folding
// section header with its count and totals, a menu, and a diff shown in place a page at a time.
import { currentLang, dateTime, t } from '../../i18n'
import { num } from '../../locales/intl'
import { fileBadge } from '../../ui/file-icons'
import type { Tone } from '../../ui/format'
import { html, useEffect, useRef } from '../../vendor/preact.mjs'
import { Icon, type IconName } from '../icon'
import type { AgentState, CommitFile, CommitRow } from '../../protocol'
import { ago, agoShort, mostlyOne } from '../../ui/format'
import {
  type ChangeDiff,
  commitShowsFiles,
  type DiffSource,
  diffKey,
  moreDiff,
  openAgentOf,
  toggleCommit,
  toggleDiff,
  toggleMenu,
  toggleSection,
  useAppState
} from '../store'
import { Diff } from './pull-request'

export const STATUS_TONE: Record<string, Tone> = {
  A: 'success',
  '?': 'success',
  D: 'danger',
  U: 'danger',
  R: 'warning',
  C: 'warning'
}

const STATUSES = new Set(['M', 'A', 'D', 'R', 'C', 'T', 'U', '?'])
export const statusLabel = (status: string) => (STATUSES.has(status) ? t(`status.${status}` as 'status.M') : status)

const n = (value: number) => num(currentLang(), value)

/** `+12 −3`, as Orca's rows show them; nothing when both are zero, `bin` for a binary file. */
export function Counts({
  added,
  removed,
  strong = false
}: {
  added?: number | null
  removed?: number | null
  strong?: boolean
}) {
  if (added === null || removed === null)
    return html`<span class="counts xxs muted" title=${t('changes.binary')}>${t('changes.binaryShort')}</span>`
  const a = added ?? 0
  const r = removed ?? 0
  if (a === 0 && r === 0) return null
  return html`<span
    class=${`counts${strong ? ' strong' : ''}`}
    title=${t('changes.linesTitle', a, r)}
    aria-label=${t('changes.linesTitle', a, r)}
    >${a > 0 ? html`<span class="add">+${n(a)}</span>` : null}${a > 0 && r > 0 ? ' ' : null}${
      r > 0 ? html`<span class="del">−${n(r)}</span>` : null
    }</span
  >`
}

/**
 * How large a folding row is: its file count while the files are hidden, its lines once they show. A
 * line total never stands without the files that make it.
 */
export function Size({
  shown,
  files,
  added,
  removed
}: {
  shown: boolean
  files?: number
  added?: number | null
  removed?: number | null
}) {
  if (shown) return html`<${Counts} added=${added ?? 0} removed=${removed ?? 0} />`
  return files ? html`<span class="counts muted">${t('changes.fileCount', files)}</span>` : null
}

type SizedFile = { path: string; added?: number | null; removed?: number | null }

/** Under a large list's header, the one file that makes most of its lines; a click opens that file's diff. */
export function Mostly<T extends SizedFile>({ rows, onOpen }: { rows: readonly T[]; onOpen: (row: T) => void }) {
  const row = mostlyOne(rows)
  if (!row) return null
  const size = [row.added ? `+${n(row.added)}` : null, row.removed ? `−${n(row.removed)}` : null].filter(Boolean)
  return html`<button class="mostly" title=${`${row.path}\n${t('changes.mostlyTitle')}`} onClick=${() => onOpen(row)}>
    <span class="truncate">${t('changes.mostly', row.path.slice(row.path.lastIndexOf('/') + 1), size.join(' '))}</span>
  </button>`
}

/** How long ago a file was last written on disk, when that was read. */
export function Age({ at }: { at?: number }) {
  if (at === undefined) return null
  return html`<span class="file-age" title=${t('changes.writtenTitle', dateTime(at))}>${agoShort(at)}</span>`
}

/** What an agent does in a worktree, in two or three words. */
export const agentWord = (state: AgentState) => t(state === 'working' ? 'agent.working' : 'agent.waiting')

/** Beside a worktree's row: an agent is at work or waits there, and a click opens it. Nothing when that is not known. */
export function AgentButton({ dir, state }: { dir: string; state: AgentState | null }) {
  if (!state) return null
  const label = `${agentWord(state)}: ${t('pr.openAgent')}`
  return html`<button
    class=${`icon-btn agent-btn ${state === 'working' ? 'tone-success' : 'tone-warning'}`}
    title=${label}
    aria-label=${label}
    onClick=${(event: Event) => {
      event.stopPropagation()
      void openAgentOf(dir)
    }}
  >
    <${Icon} name=${state === 'working' ? 'bot' : 'messageCircleQuestion'} size=${14} />
  </button>`
}

/** A file's type, drawn from its name; a type the set does not know is a plain file. */
export function FileIcon({ path }: { path: string }) {
  const badge = fileBadge(path)
  if (!badge) return html`<${Icon} name="file" size=${14} class="file-icon plain" />`
  const size = badge.label.length > 2 ? 6 : badge.label.length > 1 ? 7.5 : 9
  return html`<svg class="icon file-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="0.5" y="1.5" width="15" height="13" rx="3" fill=${badge.bg} />
    <text
      x="8"
      y="8.4"
      text-anchor="middle"
      dominant-baseline="middle"
      fill=${badge.fg}
      font-size=${size}
      font-weight="700"
      font-family="-apple-system, 'Segoe UI', system-ui, sans-serif"
    >
      ${badge.label}
    </text>
  </svg>`
}

export type RowAction = { icon: IconName; label: string; run: () => void; danger?: boolean }

export function ActionButton({ action, disabled }: { action: RowAction; disabled: boolean }) {
  return html`<button
    class=${`icon-btn${action.danger ? ' danger' : ''}`}
    title=${action.label}
    aria-label=${action.label}
    disabled=${disabled}
    onClick=${(event: Event) => {
      event.stopPropagation()
      action.run()
    }}
  >
    <${Icon} name=${action.icon} size=${14} />
  </button>`
}

/** One file: its type, name and folder, its lines and Git's letter; its actions show on hover and focus. */
export function FileRow({
  path,
  from = null,
  status,
  added,
  removed,
  onOpen,
  open,
  actions = [],
  title,
  tag = null,
  writtenAt,
  still = false,
  disabled = false
}: {
  path: string
  from?: string | null
  status: string
  added?: number | null
  removed?: number | null
  onOpen?: () => void
  /** Only named: there is nothing to open. */
  still?: boolean
  /** Whether a diff shown in place is open below the row; undefined when the row opens elsewhere. */
  open?: boolean
  actions?: RowAction[]
  title?: string
  /** A button of its own between the name and the counts; the rest of the row still opens the file. */
  tag?: unknown
  writtenAt?: number
  disabled?: boolean
}) {
  const slash = path.lastIndexOf('/')
  const tone = STATUS_TONE[status] ?? 'warning'
  const letter = status === '?' ? 'U' : status
  const hover = title ?? (from ? `${from} → ${path}` : path)
  const side = html`<${Age} at=${writtenAt} />
    <${Counts} added=${added} removed=${removed} />
    <span class=${`file-status tone-${tone}`} title=${statusLabel(status)}>${letter}</span>`
  return html`<div class=${`file-row${tag ? ' tagged' : ''}`}>
    <button class="file-main" aria-expanded=${open} title=${hover} disabled=${still} onClick=${onOpen}>
      <${FileIcon} path=${path} />
      <span class="file-text">
        <span class=${`file-name${status === 'D' ? ' gone' : ''}`}>${path.slice(slash + 1)}</span>
        ${
          from
            ? html`<span class="file-dir">${t('changes.from', from)}</span>`
            : slash > 0
              ? html`<span class="file-dir">${path.slice(0, slash)}</span>`
              : null
        }
      </span>
      ${tag ? null : side}
    </button>
    ${
      // a button cannot hold another: past the tag the row goes on as a second one, for the mouse only
      tag
        ? html`${tag}<button class="file-side" tabindex="-1" aria-hidden="true" title=${hover} onClick=${onOpen}>
              ${side}
            </button>`
        : null
    }
    ${
      actions.length > 0
        ? html`<span class="row-actions">
            ${actions.map((action) => html`<${ActionButton} action=${action} disabled=${disabled} />`)}
          </span>`
        : null
    }
  </div>`
}

/** A folding group header: chevron, label, count and line totals, with its actions on the right. */
export function SectionHead({
  id,
  title,
  count,
  totals,
  actions = [],
  disabled = false,
  hint,
  icon,
  note,
  locked = false
}: {
  id: string
  title: string
  count: number | string | null
  totals?: { added: number; removed: number } | null
  actions?: RowAction[]
  disabled?: boolean
  hint?: string
  icon?: IconName
  /** A word after the count, such as how many nested checkouts the section also holds. */
  note?: string | null
  /** Open whatever its fold says, while a filter shows what it found; the fold comes back after. */
  locked?: boolean
}) {
  const { collapsed } = useAppState()
  const closed = !locked && collapsed.includes(id)
  return html`<div class="section-bar">
    <button
      class="section-toggle"
      aria-expanded=${!closed}
      title=${hint ?? title}
      onClick=${() => (locked ? undefined : toggleSection(id))}
    >
      <${Icon} name="chevronRight" size=${12} class=${`chev muted${closed ? '' : ' open'}`} />
      ${icon ? html`<${Icon} name=${icon} size=${13} class="muted" />` : null}
      <h2 class="section-label truncate">${title}</h2>
      ${count === null ? null : html`<span class="pill">${count}</span>`}
      ${note ? html`<span class="xxs muted truncate">${note}</span>` : null}
      ${
        // a folded section shows no line total: a number never stands without the rows behind it
        totals && !closed ? html`<${Counts} added=${totals.added} removed=${totals.removed} />` : null
      }
    </button>
    <span class="row-actions">
      ${actions.map((action) => html`<${ActionButton} action=${action} disabled=${disabled} />`)}
    </span>
  </div>`
}

export type MenuItem =
  | {
      kind: 'item'
      icon?: IconName
      label: string
      hint?: string
      run: () => void
      disabled?: boolean
      checked?: boolean
    }
  | { kind: 'separator' }

/** A dropdown under its button; Escape or a click outside closes it. */
export function Menu({ id, items, align = 'right' }: { id: string; items: MenuItem[]; align?: 'left' | 'right' }) {
  const { menu } = useAppState()
  const ref = useRef<HTMLDivElement>(null)
  const open = menu === id
  useEffect(() => {
    if (!open) return
    const away = (event: Event) => {
      const root = ref.current?.parentElement
      if (root && event.target instanceof Node && root.contains(event.target)) return
      toggleMenu(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') toggleMenu(null)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', escape)
    // the first item takes the focus, so the keyboard can walk the menu at once
    ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  if (!open) return null
  const walk = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = (at + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }
  return html`<div ref=${ref} class=${`menu ${align}`} role="menu" onKeyDown=${walk}>
    ${items.map((item) =>
      item.kind === 'separator'
        ? html`<div class="menu-sep" role="separator"></div>`
        : html`<button
            class="menu-item"
            role=${item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked=${item.checked}
            title=${item.hint ?? item.label}
            disabled=${item.disabled}
            onClick=${() => {
              toggleMenu(null)
              item.run()
            }}
          >
            ${
              item.checked !== undefined
                ? html`<${Icon} name="check" size=${14} class=${item.checked ? '' : 'hidden'} />`
                : item.icon
                  ? html`<${Icon} name=${item.icon} size=${14} class="muted" />`
                  : html`<span class="menu-gap"></span>`
            }
            <span class="grow truncate">${item.label}</span>
          </button>`
    )}
  </div>`
}

/** A diff shown in place, a page at a time: a large one loads its next lines on demand, never all at once. */
export function DiffBlock({ source }: { source: DiffSource }) {
  const { diffs } = useAppState()
  const diff: ChangeDiff | undefined = diffs[diffKey(source)]
  const note = (text: string) => html`<p class="xs muted" style="margin:0;padding:4px 6px">${text}</p>`
  if (diff === undefined || diff === 'loading') return note(t('common.loadingDiff'))
  if ('error' in diff) return html`<p class="notice danger">${diff.error}</p>`
  if (diff.patch === null) return note(t('changes.binary'))
  if (!diff.patch) return note(t('changes.noTextChanges'))
  const shown = diff.next ?? diff.total
  return html`<div class="stack" style="gap:4px">
    <${Diff} patch=${diff.patch} />
    ${
      diff.next !== null
        ? html`<button class="btn sm outline" disabled=${diff.more} onClick=${() => moreDiff(source)}>
            ${diff.more ? t('common.loading') : t('changes.moreLines', shown, diff.total)}
          </button>`
        : null
    }
  </div>`
}

/** Files read from a commit, each opening its diff below it, a page at a time; `oidOf` is the commit that holds it. */
export function HeldFiles<T extends CommitFile>({
  files,
  cut,
  oidOf
}: {
  files: readonly T[]
  cut: boolean
  oidOf: (file: T) => string
}) {
  const { openDiffs } = useAppState()
  return html`<div class="files nested">
    ${files.map((file) => {
      const { path, from, status, added, removed } = file
      const source = { kind: 'commit' as const, oid: oidOf(file), path }
      const open = openDiffs.includes(diffKey(source))
      return html`<div key=${`${source.oid}:${path}`}>
        <${FileRow} ...${{ path, from, status, added, removed }} open=${open} onOpen=${() => toggleDiff(source)} />
        ${open ? html`<div class="diff-slot"><${DiffBlock} source=${source} /></div>` : null}
      </div>`
    })}
    ${cut ? html`<p class="xxs muted" style="margin:0;padding:2px 6px">${t('commits.filesCut')}</p>` : null}
  </div>`
}

/** A commit's files, or why there are none to show. */
export function CommitFiles({ oid }: { oid: string }) {
  const { commitFiles } = useAppState()
  const files = commitFiles[oid]
  const note = (text: string) => html`<p class="xs muted" style="margin:0;padding:4px 6px 4px 26px">${text}</p>`
  if (files === undefined || files === 'loading') return note(t('common.loadingDiff'))
  if ('error' in files) return html`<p class="notice danger">${files.error}</p>`
  if (files.files.length === 0) return note(t('commits.noFiles'))
  return html`<${HeldFiles} files=${files.files} cut=${files.truncated} oidOf=${() => oid} />`
}

/** A commit's line: subject, short id, author and age, and how many files it changed, or their lines once they show. */
export function CommitItem({ commit }: { commit: CommitRow }) {
  const state = useAppState()
  const open = state.openCommits.includes(commit.oid)
  return html`<div>
    <button
      class="commit-row"
      aria-expanded=${open}
      title=${commit.subject}
      onClick=${() => void toggleCommit(commit.oid)}
    >
      <${Icon} name="chevronRight" size=${12} class=${`chev muted${open ? ' open' : ''}`} />
      <span class="file-text">
        <span class="file-name">${commit.subject}</span>
        <span class="file-dir">${commit.short} · ${commit.author} · ${ago(commit.date)}</span>
      </span>
      <${Size}
        shown=${commitShowsFiles(commit.oid, state)}
        files=${commit.files}
        added=${commit.added}
        removed=${commit.removed}
      />
    </button>
    ${open ? html`<${CommitFiles} oid=${commit.oid} />` : null}
  </div>`
}
