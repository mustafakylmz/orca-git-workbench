// The focused workspace's uncommitted changes, as Orca's Source Control panel lists them: the
// branch and how far it is from its upstream, a commit box, then merge conflicts, staged, unstaged
// and untracked files. A row opens its diff below it; its buttons stage, unstage or discard it.
import type { ChangeArea, WorkingChange, WorkingTree } from '../../protocol'
import { t } from '../../i18n'
import { freshness, type Tone } from '../../ui/format'
import { html, useState } from '../../vendor/preact.mjs'
import { Icon, type IconName } from '../icon'
import {
  actOnChanges,
  changeKey,
  type ChangeDiff,
  loadChanges,
  openChangedFile,
  setCommitMessage,
  toggleChange,
  useAppState
} from '../store'
import { KindTabs } from './list'
import { Diff } from './pull-request'

const STATUS_TONE: Record<string, Tone> = {
  A: 'success',
  '?': 'success',
  D: 'danger',
  U: 'danger',
  R: 'warning',
  C: 'warning'
}

const STATUSES = new Set(['M', 'A', 'D', 'R', 'C', 'T', 'U', '?'])
const statusLabel = (status: string) => (STATUSES.has(status) ? t(`status.${status}` as 'status.M') : status)

const AREAS: ChangeArea[] = ['conflict', 'staged', 'unstaged', 'untracked']

type RowAction = { icon: IconName; label: string; run: () => void; danger?: boolean }

function ActionButton({ action, disabled }: { action: RowAction; disabled: boolean }) {
  return html`<button
    class=${`icon-btn${action.danger ? ' danger' : ''}`}
    title=${action.label}
    aria-label=${action.label}
    disabled=${disabled}
    onClick=${action.run}
  >
    <${Icon} name=${action.icon} size=${14} />
  </button>`
}

/** Discarding cannot be undone: it asks once, in place, naming what goes. */
function Confirm({ text, onYes, onNo }: { text: string; onYes: () => void; onNo: () => void }) {
  return html`<div class="notice warning row wrap" style="margin:2px 4px 6px" role="alert">
    <span class="grow">${text}</span>
    <button class="btn sm danger" onClick=${onYes}>${t('changes.discard')}</button>
    <button class="btn sm ghost" onClick=${onNo}>${t('common.cancel')}</button>
  </div>`
}

function rowActions(change: WorkingChange, discard: () => void): RowAction[] {
  const stage = {
    icon: 'plus' as const,
    label: t('changes.stage'),
    run: () => void actOnChanges(t('busy.staging'), { kind: 'stage', paths: [change.path] })
  }
  const discardAction = {
    icon: 'undo2' as const,
    label: change.area === 'untracked' ? t('changes.deleteFile') : t('changes.discardChanges'),
    run: discard,
    danger: true
  }
  if (change.area === 'staged')
    return [
      {
        icon: 'minus',
        label: t('changes.unstage'),
        run: () => void actOnChanges(t('busy.unstaging'), { kind: 'unstage', paths: [change.path] })
      }
    ]
  if (change.area === 'conflict') return [{ ...stage, label: t('changes.markResolved') }]
  return [discardAction, stage]
}

function ChangeRow({ change, canOpen }: { change: WorkingChange; canOpen: boolean }) {
  const { openChanges, changeDiffs, busy } = useAppState()
  const [confirming, setConfirming] = useState(false)
  const key = changeKey(change.area, change.path)
  const open = openChanges.includes(key)
  const diff = changeDiffs[key]
  const slash = change.path.lastIndexOf('/')
  const tone = STATUS_TONE[change.status] ?? 'warning'
  const actions = rowActions(change, () => setConfirming(true))
  const deleted = change.status === 'D'
  return html`<div key=${key}>
    <div class="row change-row" style="gap:0">
      <button
        class="list-row grow"
        aria-expanded=${open}
        title=${change.from ? `${change.from} → ${change.path}` : change.path}
        onClick=${() => toggleChange(change.area, change.path)}
      >
        <span class=${`file-status tone-${tone}`} title=${statusLabel(change.status)}
          >${change.status === '?' ? 'U' : change.status}</span
        >
        <span class="body">
          <span class="primary" style=${deleted ? 'text-decoration:line-through' : ''}
            >${change.path.slice(slash + 1)}</span
          >
          ${
            change.from
              ? html`<span class="secondary">${t('changes.from', change.from)}</span>`
              : slash > 0
                ? html`<span class="secondary">${change.path.slice(0, slash)}</span>`
                : null
          }
        </span>
      </button>
      ${
        canOpen && !deleted
          ? html`<${ActionButton}
              action=${{ icon: 'externalLink', label: t('common.openInEditor'), run: () => void openChangedFile(change.path) }}
              disabled=${false}
            />`
          : null
      }
      ${actions.map((action) => html`<${ActionButton} action=${action} disabled=${busy !== null} />`)}
    </div>
    ${
      confirming
        ? html`<${Confirm}
            text=${change.area === 'untracked' ? t('changes.confirmDelete', change.path) : t('changes.confirmDiscard', change.path)}
            onYes=${() => {
              setConfirming(false)
              void actOnChanges(t('busy.discarding'), { kind: 'discard', paths: [change.path] })
            }}
            onNo=${() => setConfirming(false)}
          />`
        : null
    }
    ${open ? html`<div style="padding:2px 0 8px"><${ChangeDiffView} diff=${diff} /></div>` : null}
  </div>`
}

function ChangeDiffView({ diff }: { diff: ChangeDiff | undefined }) {
  if (diff === undefined || diff === 'loading')
    return html`<p class="xs muted" style="margin:0;padding:4px 6px">${t('common.loadingDiff')}</p>`
  if ('error' in diff) return html`<p class="notice danger">${diff.error}</p>`
  if (diff.patch === null) return html`<p class="xs muted" style="margin:0;padding:4px 6px">${t('changes.binary')}</p>`
  if (!diff.patch) return html`<p class="xs muted" style="margin:0;padding:4px 6px">${t('changes.noTextChanges')}</p>`
  return html`${diff.truncated ? html`<p class="xs muted" style="margin:0 0 4px">${t('changes.diffCut')}</p>` : null}<${Diff}
      patch=${diff.patch}
    />`
}

function Section({
  area,
  title,
  rows,
  canOpen
}: {
  area: ChangeArea
  title: string
  rows: WorkingChange[]
  canOpen: boolean
}) {
  const { busy } = useAppState()
  const [confirming, setConfirming] = useState(false)
  const paths = rows.map((row) => row.path)
  const all: RowAction[] =
    area === 'staged'
      ? [
          {
            icon: 'minus',
            label: t('changes.unstageAll'),
            run: () => void actOnChanges(t('busy.unstaging'), { kind: 'unstage', paths })
          }
        ]
      : area === 'conflict'
        ? []
        : [
            {
              icon: 'undo2',
              label: area === 'untracked' ? t('changes.deleteAllUntracked') : t('changes.discardAll'),
              run: () => setConfirming(true),
              danger: true
            },
            {
              icon: 'plus',
              label: t('changes.stageAll'),
              run: () => void actOnChanges(t('busy.staging'), { kind: 'stage', paths })
            }
          ]
  return html`<section class="stack" style="gap:2px">
    <div class="section-head" style="min-height:24px">
      <h2 class="section-label">${title}</h2>
      <span class="pill">${rows.length}</span>
      <span class="grow"></span>
      ${all.map((action) => html`<${ActionButton} action=${action} disabled=${busy !== null} />`)}
    </div>
    ${
      confirming
        ? html`<${Confirm}
            text=${area === 'untracked' ? t('changes.confirmDeleteMany', rows.length) : t('changes.confirmDiscardMany', rows.length)}
            onYes=${() => {
              setConfirming(false)
              void actOnChanges(t('busy.discarding'), { kind: 'discard', paths })
            }}
            onNo=${() => setConfirming(false)}
          />`
        : null
    }
    <div class="list">
      ${rows.map((change) => html`<${ChangeRow} key=${changeKey(change.area, change.path)} change=${change} canOpen=${canOpen} />`)}
    </div>
  </section>`
}

/** The branch, where it stands against its upstream, and Fetch, Pull and Push. */
function BranchCard({ tree }: { tree: WorkingTree }) {
  const { busy } = useAppState()
  const publish = tree.branch !== null && tree.upstream === null
  const pushLabel = publish
    ? tree.pushRemote
      ? t('changes.publishTo', tree.pushRemote)
      : t('changes.noRemote')
    : tree.ahead > 0
      ? t('changes.pushCount', tree.ahead)
      : t('changes.push')
  return html`<div class="status">
    <div class="status-head">
      <${Icon} name="gitBranch" size=${14} class="muted" />
      <span class="grow" style="display:flex;flex-direction:column;min-width:0">
        <span class="truncate" style="font-weight:600" title=${tree.branch ?? ''}
          >${tree.branch ?? (tree.head ? t('changes.detachedAt', tree.head) : t('changes.noCommitYet'))}</span
        >
        <span class="xxs muted truncate" title=${tree.dir}
          >${tree.upstream ? `${tree.upstream}${tree.ahead || tree.behind ? ` · ${tree.ahead}↑ ${tree.behind}↓` : ` · ${t('changes.upToDate')}`}` : tree.branch ? t('changes.notPublished') : tree.dir}</span
        >
      </span>
      <button
        class="icon-btn"
        title=${t('changes.fetch')}
        aria-label=${t('changes.fetch')}
        disabled=${busy !== null}
        onClick=${() => void actOnChanges(t('busy.fetching'), { kind: 'fetch' })}
      >
        <${Icon} name="refreshCw" size=${14} class=${busy === t('busy.fetching') ? 'spin' : ''} />
      </button>
      <button
        class="btn sm outline"
        title=${tree.upstream ? t('changes.pullTitle', tree.upstream) : t('changes.noUpstream')}
        disabled=${busy !== null || !tree.upstream}
        onClick=${() => void actOnChanges(t('busy.pulling'), { kind: 'pull' })}
      >
        <${Icon}
          name="arrowDown"
          size=${14}
        />${tree.behind > 0 ? t('changes.pullCount', tree.behind) : t('changes.pull')}
      </button>
      <button
        class=${`btn sm ${tree.ahead > 0 || publish ? 'primary' : 'outline'}`}
        title=${publish ? t('changes.publishTitle') : t('changes.pushTitle')}
        disabled=${busy !== null || !tree.branch || (publish ? !tree.pushRemote : tree.ahead === 0)}
        onClick=${() => void actOnChanges(t('busy.pushing'), { kind: 'push' })}
      >
        <${Icon} name="arrowUp" size=${14} />${pushLabel}
      </button>
    </div>
  </div>`
}

function CommitBox({ tree }: { tree: WorkingTree }) {
  const { busy, commitMessage } = useAppState()
  const staged = tree.changes.filter((change) => change.area === 'staged').length
  const conflicts = tree.changes.some((change) => change.area === 'conflict')
  const ready = staged > 0 && !conflicts && commitMessage.trim() !== '' && busy === null
  const commit = () => {
    if (ready) void actOnChanges(t('busy.committing'), { kind: 'commit', message: commitMessage })
  }
  return html`<div class="stack" style="gap:6px">
    <textarea
      aria-label=${t('changes.commitMessage')}
      placeholder=${staged > 0 ? t('changes.messagePlaceholder') : t('changes.stageFirst')}
      value=${commitMessage}
      rows=${2}
      onInput=${(event: Event) => setCommitMessage((event.target as HTMLTextAreaElement).value)}
      onKeyDown=${(event: KeyboardEvent) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault()
          commit()
        }
      }}
    ></textarea>
    <button class="btn primary" disabled=${!ready} onClick=${commit}>
      <${Icon}
        name="check"
        size=${14}
      />${busy === t('busy.committing') ? t('changes.committing') : staged > 0 ? t('changes.commitCount', staged) : t('changes.commit')}
    </button>
  </div>`
}

function Tree({ tree }: { tree: WorkingTree }) {
  const sections = AREAS.map((area) => ({
    area,
    title: t(`changes.section.${area}`),
    rows: tree.changes.filter((change) => change.area === area)
  })).filter((section) => section.rows.length > 0)
  return html`<div class="stack" style="gap:12px">
    ${
      tree.botProject
        ? html`<p class="notice warning">
            ${t('changes.botProject', tree.botProject)}
            <span class="mono">${tree.dir}</span>.
          </p>`
        : null
    }
    <${BranchCard} tree=${tree} />
    <${CommitBox} tree=${tree} />
    ${tree.truncated ? html`<p class="notice warning">${t('changes.truncated', tree.changes.length)}</p>` : null}
    ${
      sections.length === 0
        ? html`<p class="empty">${t('changes.none')}</p>`
        : sections.map((section) => html`<${Section} key=${section.area} ...${section} canOpen=${!tree.botProject} />`)
    }
  </div>`
}

/** The Changes view: what the focused workspace has not committed or pushed yet. */
export function ChangesView() {
  const { changes, changesError, workspace, notice, busy } = useAppState()
  return html`<div>
    <div class="topbar">
      <span class="row grow" style="padding-left:6px">
        <${Icon} name="fileDiff" size=${14} class="muted" />
        <span class="xs truncate">${workspace?.displayName ?? t('common.changes')}</span>
      </span>
      ${busy ? html`<span class="xxs muted">${busy}...</span>` : changes?.status === 'ready' ? html`<span class="xxs muted">${t('time.updated', freshness(changes.checkedAt))}</span>` : null}
      <button
        class="icon-btn"
        title=${t('common.refresh')}
        aria-label=${t('common.refresh')}
        onClick=${() => void loadChanges()}
      >
        <${Icon} name="refreshCw" />
      </button>
    </div>
    <div class="stack" style="padding-top:12px">
      <${KindTabs} active="changes" />
      ${notice ? html`<p class=${`notice ${notice.tone}`} role="status">${notice.text}</p>` : null}
      ${changesError ? html`<p class="notice danger">${t('changes.couldNotRead', changesError)}</p>` : null}
      ${
        !workspace
          ? html`<p class="empty">${t('common.noWorkspace')}</p>`
          : !changes
            ? changesError
              ? null
              : html`<p class="empty">${t('changes.reading')}</p>`
            : changes.status === 'none'
              ? html`<p class="empty">${changes.reason}</p>`
              : html`<${Tree} tree=${changes} />`
      }
    </div>
  </div>`
}
