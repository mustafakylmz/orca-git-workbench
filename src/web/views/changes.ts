// A worktree's changes, as Orca's Source Control panel lists them: the folder picked in the header
// (the focused worktree unless another one of its project is picked), its branch and how far it is
// from its upstream, a commit box, then merge conflicts, staged, unstaged and untracked files, and
// the outgoing, incoming and recent commits. A row opens its diff below it.
import type { ChangeArea, ChangeTarget, CommitRow, StashEntry, WorkingChange, WorkingTree } from '../../protocol'
import { t } from '../../i18n'
import { ago, freshness, type Tone } from '../../ui/format'
import { html, useState } from '../../vendor/preact.mjs'
import { Icon, type IconName } from '../icon'
import {
  actOnChanges,
  changeKey,
  type ChangeDiff,
  commitFileKey,
  generateCommitMessage,
  loadChanges,
  openChangedFile,
  pickTarget,
  setAmend,
  setCommitMessage,
  toggleBranchMenu,
  toggleChange,
  toggleCommit,
  toggleCommitFile,
  togglePicker,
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
function Confirm({
  text,
  onYes,
  onNo,
  yes = t('changes.discard')
}: {
  text: string
  onYes: () => void
  onNo: () => void
  yes?: string
}) {
  return html`<div class="notice warning row wrap" style="margin:2px 4px 6px" role="alert">
    <span class="grow">${text}</span>
    <button class="btn sm danger" onClick=${onYes}>${yes}</button>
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

/** The folder shown: its project and branch, which opens the picker of the project's worktrees. */
function FolderPicker() {
  const { changes, changeTargets, changeDir, pickerOpen, workspace } = useAppState()
  const shown = changeTargets?.targets.find((target) => target.dir === changeDir)
  const tree = changes?.status === 'ready' ? changes : null
  const project = tree?.project ?? shown?.project ?? workspace?.displayName ?? t('common.changes')
  const branch = tree
    ? (tree.branch ?? (tree.head ? t('changes.detachedAt', tree.head) : null))
    : (shown?.branch ?? null)
  const label = branch ? `${project} · ${branch}` : project
  return html`<button
    class="picker"
    aria-expanded=${pickerOpen}
    aria-haspopup="listbox"
    title=${tree ? `${label}\n${tree.dir}` : t('changes.pickFolder')}
    onClick=${togglePicker}
  >
    <${Icon} name="gitBranch" size=${14} class="muted" />
    <span class="truncate">${label}</span>
    <${Icon} name="chevronDown" size=${14} class="muted" />
  </button>`
}

function TargetRow({ target, current }: { target: ChangeTarget; current: boolean }) {
  const count = target.changes
  return html`<button
    class=${`list-row${current ? ' current' : ''}`}
    role="option"
    aria-selected=${current}
    title=${target.dir}
    onClick=${() => pickTarget(target.dir)}
  >
    <${Icon} name="gitBranch" size=${14} class=${count ? 'tone-warning' : 'muted'} />
    <span class="body">
      <span class="primary">${target.branch ?? (count === null ? target.name : t('changes.detached'))}</span>
      <span class="secondary"
        >${[
          target.project,
          target.name !== target.project && target.name !== target.branch ? target.name : null,
          target.focused ? t('changes.focused') : null,
          target.main ? t('changes.mainCheckout') : null,
          target.worker ? t('changes.botWorker', t('bot.state', target.worker.state)) : null,
          target.worker?.chat ?? null
        ]
          .filter(Boolean)
          .join(' · ')}</span
      >
    </span>
    <span class="side">
      ${
        count === null
          ? html`<span class="xxs">${t('changes.unreadable')}</span>`
          : count > 0
            ? html`<span class="tag tone-warning">${t('changes.changedCount', count)}</span>`
            : html`<span class="xxs">${t('changes.clean')}</span>`
      }
      ${target.changedAt ? html`<span class="xxs">${freshness(target.changedAt)}</span>` : null}
    </span>
  </button>`
}

function TargetList() {
  const { changeTargets, changeDir } = useAppState()
  if (!changeTargets) return html`<p class="xs muted" style="margin:0;padding:6px">${t('changes.readingFolders')}</p>`
  return html`<div class="status">
    <div class="list" role="listbox" aria-label=${t('changes.pickFolder')} style="padding:2px">
      ${changeTargets.targets.map(
        (target) => html`<${TargetRow} key=${target.dir} target=${target} current=${target.dir === changeDir} />`
      )}
    </div>
  </div>`
}

/** The local branches to switch to, and a name to create one from HEAD. */
function BranchMenu() {
  const { branchMenu, busy } = useAppState()
  const [name, setName] = useState('')
  if (!branchMenu) return null
  const create = () => {
    if (name.trim()) void actOnChanges(t('busy.creatingBranch'), { kind: 'createBranch', name: name.trim() })
  }
  return html`<div class="status-body stack" style="gap:6px;padding:6px">
    <div class="row" style="gap:6px">
      <input
        class="grow"
        aria-label=${t('changes.newBranch')}
        placeholder=${t('changes.newBranch')}
        value=${name}
        onInput=${(event: Event) => setName((event.target as HTMLInputElement).value)}
        onKeyDown=${(event: KeyboardEvent) => {
          if (event.key === 'Enter') create()
        }}
      />
      <button class="btn sm outline" disabled=${busy !== null || !name.trim()} onClick=${create}>
        <${Icon} name="plus" size=${14} />${t('changes.createBranch')}
      </button>
    </div>
    ${
      branchMenu === 'loading'
        ? html`<p class="xs muted" style="margin:0">${t('changes.readingBranches')}</p>`
        : 'error' in branchMenu
          ? html`<p class="notice danger">${branchMenu.error}</p>`
          : html`<div class="list" style="max-height:220px;overflow:auto">
              ${branchMenu.branches.map(
                (branch) =>
                  html`<button
                    class=${`list-row${branch.current ? ' current' : ''}`}
                    disabled=${busy !== null || branch.current || branch.checkedOutAt !== null}
                    onClick=${() => void actOnChanges(t('busy.switching'), { kind: 'switchBranch', name: branch.name })}
                  >
                    <${Icon} name=${branch.current ? 'check' : 'gitBranch'} size=${14} class="muted" />
                    <span class="body">
                      <span class="primary">${branch.name}</span>
                      ${
                        branch.checkedOutAt && !branch.current
                          ? html`<span class="secondary"
                              >${t('changes.checkedOutElsewhere', branch.checkedOutAt)}</span
                            >`
                          : null
                      }
                    </span>
                  </button>`
              )}
            </div>`
    }
  </div>`
}

/** The branch, where it stands against its upstream, and Fetch, Pull, Push and Sync. */
function BranchCard({ tree }: { tree: WorkingTree }) {
  const { busy, branchMenu } = useAppState()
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
      <button
        class="summary"
        aria-expanded=${branchMenu !== null}
        title=${t('changes.switchBranch')}
        onClick=${() => void toggleBranchMenu()}
        style="flex-direction:column;align-items:flex-start;gap:0"
      >
        <span class="row" style="gap:4px;max-width:100%">
          <span class="truncate" style="font-weight:600;font-size:12px"
            >${tree.branch ?? (tree.head ? t('changes.detachedAt', tree.head) : t('changes.noCommitYet'))}</span
          >
          <${Icon} name="chevronDown" size=${12} class="muted" />
        </span>
        <span class="xxs muted truncate" style="font-weight:400;max-width:100%"
          >${tree.upstream ? `${tree.upstream}${tree.ahead || tree.behind ? ` · ${tree.ahead}↑ ${tree.behind}↓` : ` · ${t('changes.upToDate')}`}` : tree.branch ? t('changes.notPublished') : ''}</span
        >
      </button>
      <button
        class="icon-btn"
        title=${t('changes.fetch')}
        aria-label=${t('changes.fetch')}
        disabled=${busy !== null}
        onClick=${() => void actOnChanges(t('busy.fetching'), { kind: 'fetch' })}
      >
        <${Icon} name="refreshCw" size=${14} class=${busy === t('busy.fetching') ? 'spin' : ''} />
      </button>
      ${
        tree.upstream
          ? html`<button
              class="icon-btn"
              title=${t('changes.syncTitle')}
              aria-label=${t('changes.sync')}
              disabled=${busy !== null || (tree.ahead === 0 && tree.behind === 0)}
              onClick=${() => void actOnChanges(t('busy.syncing'), { kind: 'sync' })}
            >
              <${Icon} name="arrowDownUp" size=${14} />
            </button>`
          : null
      }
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
    <${BranchMenu} />
  </div>`
}

function CommitBox({ tree }: { tree: WorkingTree }) {
  const { busy, commitMessage, amend, generatedBy } = useAppState()
  const staged = tree.changes.filter((change) => change.area === 'staged').length
  const conflicts = tree.changes.some((change) => change.area === 'conflict')
  const message = commitMessage.trim() !== ''
  const ready = !conflicts && busy === null && (amend ? !tree.unborn : staged > 0 && message)
  const canPush = tree.branch !== null && (tree.upstream !== null || tree.pushRemote !== null)
  const commit = (push: boolean) => {
    if (ready) void actOnChanges(t('busy.committing'), { kind: 'commit', message: commitMessage, amend, push })
  }
  const generating = busy === t('busy.generating')
  return html`<div class="stack" style="gap:6px">
    <div class="composer-box">
      <textarea
        aria-label=${t('changes.commitMessage')}
        placeholder=${amend ? t('changes.amendPlaceholder') : staged > 0 ? t('changes.messagePlaceholder') : t('changes.stageFirst')}
        value=${commitMessage}
        rows=${3}
        onInput=${(event: Event) => setCommitMessage((event.target as HTMLTextAreaElement).value)}
        onKeyDown=${(event: KeyboardEvent) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            commit(false)
          }
        }}
      ></textarea>
      <button
        class="icon-btn ai"
        title=${t('changes.generate')}
        aria-label=${t('changes.generate')}
        disabled=${busy !== null || staged === 0}
        onClick=${() => void generateCommitMessage()}
      >
        <${Icon} name=${generating ? 'loaderCircle' : 'sparkles'} size=${14} class=${generating ? 'spin' : ''} />
      </button>
    </div>
    ${generatedBy ? html`<p class="xxs muted" style="margin:0">${t('changes.generated', generatedBy)}</p>` : null}
    <div class="row" style="gap:6px">
      <label class="row xs grow" style="gap:4px;cursor:pointer">
        <input
          type="checkbox"
          checked=${amend}
          disabled=${tree.unborn}
          onChange=${(event: Event) => setAmend((event.target as HTMLInputElement).checked)}
        />
        ${t('changes.amend')}
      </label>
      <button
        class="icon-btn"
        title=${t('changes.stash')}
        aria-label=${t('changes.stash')}
        disabled=${busy !== null || tree.changes.length === 0}
        onClick=${() => void actOnChanges(t('busy.stashing'), { kind: 'stash', message: '' })}
      >
        <${Icon} name="archive" size=${14} />
      </button>
    </div>
    <div class="row" style="gap:6px">
      <button class="btn primary grow" disabled=${!ready} onClick=${() => commit(false)}>
        <${Icon} name="check" size=${14} />${
          busy === t('busy.committing')
            ? t('changes.committing')
            : amend
              ? t('changes.amendButton')
              : staged > 0
                ? t('changes.commitCount', staged)
                : t('changes.commit')
        }
      </button>
      <button
        class="btn outline"
        title=${t('changes.commitPushTitle')}
        disabled=${!ready || !canPush || amend}
        onClick=${() => commit(true)}
      >
        <${Icon} name="arrowUp" size=${14} />${t('changes.commitPush')}
      </button>
    </div>
  </div>`
}

function Stashes({ stashes }: { stashes: StashEntry[] }) {
  const { busy } = useAppState()
  const [dropping, setDropping] = useState<string | null>(null)
  if (stashes.length === 0) return null
  return html`<section class="stack" style="gap:2px">
    <div class="section-head" style="min-height:24px">
      <h2 class="section-label">${t('changes.stashes')}</h2>
      <span class="pill">${stashes.length}</span>
    </div>
    <div class="list">
      ${stashes.map(
        (stash) =>
          html`<div key=${stash.oid}>
            <div class="row change-row" style="gap:0">
              <span class="list-row grow" style="cursor:default">
                <${Icon} name="archive" size=${14} class="muted" />
                <span class="body">
                  <span class="primary">${stash.message || stash.oid.slice(0, 7)}</span>
                  <span class="secondary"
                    >${[stash.branch ? t('changes.stashOn', stash.branch) : null, stash.date ? ago(stash.date) : null]
                      .filter(Boolean)
                      .join(' · ')}</span
                  >
                </span>
              </span>
              <${ActionButton}
                action=${{ icon: 'trash', label: t('changes.stashDrop'), run: () => setDropping(stash.oid), danger: true }}
                disabled=${busy !== null}
              />
              <${ActionButton}
                action=${{
                  icon: 'undo2',
                  label: t('changes.stashPop'),
                  run: () => void actOnChanges(t('busy.applyingStash'), { kind: 'stashPop', oid: stash.oid })
                }}
                disabled=${busy !== null}
              />
            </div>
            ${
              dropping === stash.oid
                ? html`<${Confirm}
                    text=${t('changes.confirmStashDrop', stash.message || stash.oid.slice(0, 7))}
                    yes=${t('changes.stashDrop')}
                    onYes=${() => {
                      setDropping(null)
                      void actOnChanges(t('busy.droppingStash'), { kind: 'stashDrop', oid: stash.oid })
                    }}
                    onNo=${() => setDropping(null)}
                  />`
                : null
            }
          </div>`
      )}
    </div>
  </section>`
}

function CommitFiles({ oid }: { oid: string }) {
  const { commitFiles, openCommitFiles, commitDiffs } = useAppState()
  const files = commitFiles[oid]
  if (files === undefined || files === 'loading')
    return html`<p class="xs muted" style="margin:0;padding:4px 6px 4px 26px">${t('common.loadingDiff')}</p>`
  if ('error' in files) return html`<p class="notice danger">${files.error}</p>`
  if (files.files.length === 0)
    return html`<p class="xs muted" style="margin:0;padding:4px 6px 4px 26px">${t('commits.noFiles')}</p>`
  return html`<div class="list" style="padding-left:18px">
    ${files.files.map((file) => {
      const key = commitFileKey(oid, file.path)
      const open = openCommitFiles.includes(key)
      const slash = file.path.lastIndexOf('/')
      return html`<div key=${key}>
        <button
          class="list-row"
          aria-expanded=${open}
          title=${file.from ? `${file.from} → ${file.path}` : file.path}
          onClick=${() => void toggleCommitFile(oid, file.path)}
        >
          <span class=${`file-status tone-${STATUS_TONE[file.status] ?? 'warning'}`} title=${statusLabel(file.status)}
            >${file.status}</span
          >
          <span class="body">
            <span class="primary" style=${file.status === 'D' ? 'text-decoration:line-through' : ''}
              >${file.path.slice(slash + 1)}</span
            >
            ${
              file.from
                ? html`<span class="secondary">${t('changes.from', file.from)}</span>`
                : slash > 0
                  ? html`<span class="secondary">${file.path.slice(0, slash)}</span>`
                  : null
            }
          </span>
        </button>
        ${open ? html`<div style="padding:2px 0 8px"><${ChangeDiffView} diff=${commitDiffs[key]} /></div>` : null}
      </div>`
    })}
    ${files.truncated ? html`<p class="xxs muted" style="margin:0;padding:2px 6px">${t('commits.filesCut')}</p>` : null}
  </div>`
}

function CommitItem({ commit }: { commit: CommitRow }) {
  const { openCommits } = useAppState()
  const open = openCommits.includes(commit.oid)
  return html`<div>
    <button
      class="list-row"
      aria-expanded=${open}
      title=${commit.subject}
      onClick=${() => void toggleCommit(commit.oid)}
    >
      <${Icon} name="chevronRight" size=${14} class=${`chev muted${open ? ' open' : ''}`} />
      <span class="body">
        <span class="primary">${commit.subject}</span>
        <span class="secondary">${commit.short} · ${commit.author} · ${ago(commit.date)}</span>
      </span>
    </button>
    ${open ? html`<${CommitFiles} oid=${commit.oid} />` : null}
  </div>`
}

function CommitSection({
  title,
  hint,
  icon,
  commits,
  more,
  folded = false
}: {
  title: string
  hint: string
  icon: IconName
  commits: CommitRow[]
  more: boolean
  folded?: boolean
}) {
  const [closed, setClosed] = useState(folded)
  if (commits.length === 0) return null
  return html`<section class="stack" style="gap:2px">
    <button
      class="section-head"
      style="min-height:24px;background:none;border:0;padding:0;cursor:pointer;width:100%"
      aria-expanded=${!closed}
      title=${hint}
      onClick=${() => setClosed(!closed)}
    >
      <${Icon} name="chevronRight" size=${12} class=${`chev muted${closed ? '' : ' open'}`} />
      <${Icon} name=${icon} size=${14} class="muted" />
      <h2 class="section-label">${title}</h2>
      <span class="pill">${more ? `${commits.length}+` : commits.length}</span>
    </button>
    ${
      closed
        ? null
        : html`<div class="list">
            ${commits.map((commit) => html`<${CommitItem} key=${commit.oid} commit=${commit} />`)}
            ${more ? html`<p class="xxs muted" style="margin:0;padding:2px 6px">${t('commits.more', commits.length)}</p>` : null}
          </div>`
    }
  </section>`
}

function Commits() {
  const { commits, commitsError } = useAppState()
  if (commitsError) return html`<p class="notice danger">${t('commits.couldNotRead', commitsError)}</p>`
  if (!commits) return html`<p class="xs muted" style="margin:0">${t('commits.loading')}</p>`
  return html`<${CommitSection}
      title=${t('commits.outgoing')}
      hint=${t('commits.outgoingTitle', commits.against)}
      icon="arrowUp"
      commits=${commits.outgoing}
      more=${commits.outgoingMore}
    />
    ${
      commits.against
        ? html`<${CommitSection}
            title=${t('commits.incoming')}
            hint=${t('commits.incomingTitle', commits.against)}
            icon="arrowDown"
            commits=${commits.incoming}
            more=${commits.incomingMore}
          />`
        : null
    }
    <${CommitSection}
      title=${t('commits.recent')}
      hint=${t('commits.recent')}
      icon="gitCommitHorizontal"
      commits=${commits.recent}
      more=${false}
      folded=${commits.outgoing.length > 0 || commits.incoming.length > 0}
    />`
}

function Tree({ tree }: { tree: WorkingTree }) {
  const sections = AREAS.map((area) => ({
    area,
    title: t(`changes.section.${area}`),
    rows: tree.changes.filter((change) => change.area === area)
  })).filter((section) => section.rows.length > 0)
  return html`<div class="stack" style="gap:12px">
    <${BranchCard} tree=${tree} />
    <${CommitBox} tree=${tree} />
    ${tree.truncated ? html`<p class="notice warning">${t('changes.truncated', tree.changes.length)}</p>` : null}
    ${
      sections.length === 0
        ? html`<p class="empty">${t('changes.none')}</p>`
        : sections.map((section) => html`<${Section} key=${section.area} ...${section} canOpen=${true} />`)
    }
    <${Stashes} stashes=${tree.stashes} />
    <${Commits} />
  </div>`
}

/** The Changes view: what the picked worktree has not committed, pushed or pulled yet. */
export function ChangesView() {
  const { changes, changesError, workspace, notice, busy, pickerOpen } = useAppState()
  return html`<div>
    <div class="topbar">
      <span class="row grow" style="min-width:0">${workspace ? html`<${FolderPicker} />` : null}</span>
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
    ${pickerOpen ? html`<${TargetList} />` : null}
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
