// A worktree's changes, laid out as Orca's Source Control panel lays them out: the branch, a commit
// box whose one main button does what comes next (commit, stage all, push, publish, pull or sync)
// with everything else one menu away, then the changed files grouped as Git groups them. A file opens
// its diff in Orca's main area. What is not daily work (commits, stashes, the other branches and
// merging them) sits below in sections folded shut.
import type { ChangeArea, CommitRow, StashEntry, WorkingChange, WorkingTree } from '../../protocol'
import { names, t } from '../../i18n'
import { ago, freshness, totals } from '../../ui/format'
import { html, useState } from '../../vendor/preact.mjs'
import { Icon, type IconName } from '../icon'
import {
  actOnChanges,
  generateCommitMessage,
  loadChanges,
  openChange,
  pickTarget,
  primaryAction,
  type PrimaryAction,
  setAmend,
  setCommitMessage,
  toggleBranchMenu,
  toggleMenu,
  togglePicker,
  undoLastMerge,
  useAppState
} from '../store'
import { BranchesSection } from './branches'
import { KindTabs } from './list'
import { CommitItem, Counts, FileRow, Menu, type MenuItem, type RowAction, SectionHead } from './scm'

const AREAS: ChangeArea[] = ['conflict', 'staged', 'unstaged', 'untracked']

/** Discarding cannot be undone: it asks once, in place, naming what goes. */
export function Confirm({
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
  return html`<div class="notice warning row wrap" style="margin:2px 0 6px" role="alert">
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
  if (change.area === 'staged')
    return [
      {
        icon: 'minus',
        label: t('changes.unstage'),
        run: () => void actOnChanges(t('busy.unstaging'), { kind: 'unstage', paths: [change.path] })
      }
    ]
  if (change.area === 'conflict') return [{ ...stage, label: t('changes.markResolved') }]
  const discardAction = {
    icon: change.area === 'untracked' ? ('trash' as const) : ('undo2' as const),
    label: change.area === 'untracked' ? t('changes.deleteFile') : t('changes.discardChanges'),
    run: discard,
    danger: true
  }
  return [discardAction, stage]
}

function ChangeRow({ change }: { change: WorkingChange }) {
  const { busy } = useAppState()
  const [confirming, setConfirming] = useState(false)
  return html`<div>
    <${FileRow}
      path=${change.path}
      from=${change.from}
      status=${change.status}
      added=${change.added}
      removed=${change.removed}
      title=${`${change.from ? `${change.from} → ` : ''}${change.path}\n${change.area === 'conflict' ? t('changes.openConflict') : t('changes.openDiff')}`}
      onOpen=${() => void openChange(change)}
      actions=${rowActions(change, () => setConfirming(true))}
      disabled=${busy !== null}
    />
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
  </div>`
}

function Group({ area, rows }: { area: ChangeArea; rows: WorkingChange[] }) {
  const { busy, collapsed } = useAppState()
  const [confirming, setConfirming] = useState(false)
  const paths = rows.map((row) => row.path)
  const actions: RowAction[] =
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
              icon: area === 'untracked' ? 'trash' : 'undo2',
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
  return html`<section class="group">
    <${SectionHead}
      id=${area}
      title=${t(`changes.section.${area}`)}
      count=${rows.length}
      totals=${totals(rows)}
      actions=${actions}
      disabled=${busy !== null}
    />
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
    ${
      collapsed.includes(area)
        ? null
        : html`<div class="files">
            ${rows.map((change) => html`<${ChangeRow} key=${`${change.area}:${change.path}`} change=${change} />`)}
          </div>`
    }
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

function TargetList() {
  const { changeTargets, changeDir } = useAppState()
  if (!changeTargets) return html`<p class="xs muted" style="margin:0;padding:6px">${t('changes.readingFolders')}</p>`
  return html`<div class="status">
    <div class="list" role="listbox" aria-label=${t('changes.pickFolder')} style="padding:2px">
      ${changeTargets.targets.map((target) => {
        const count = target.changes
        const current = target.dir === changeDir
        return html`<button
          key=${target.dir}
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
      })}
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
  return html`<div class="status stack" style="gap:6px;padding:6px">
    <div class="row" style="gap:6px">
      <input
        class="grow"
        aria-label=${t('changes.newBranch')}
        placeholder=${t('changes.newBranch')}
        value=${name}
        onInput=${(event: Event) => setName((event.target as HTMLInputElement).value)}
        onKeyDown=${(event: KeyboardEvent) => {
          if (event.key === 'Enter') create()
          if (event.key === 'Escape') void toggleBranchMenu()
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

/** The branch and where it stands against its upstream; the name opens the branch menu. */
function BranchLine({ tree }: { tree: WorkingTree }) {
  const { branchMenu, busy } = useAppState()
  const where = tree.upstream
    ? tree.ahead || tree.behind
      ? t('changes.aheadBehind', tree.upstream, tree.ahead, tree.behind)
      : t('changes.upToDateWith', tree.upstream)
    : tree.branch
      ? t('changes.notPublished')
      : ''
  return html`<div class="stack" style="gap:6px">
    <div class="branch-line">
      <button
        class="branch-name"
        aria-expanded=${branchMenu !== null}
        title=${t('changes.switchBranch')}
        onClick=${() => void toggleBranchMenu()}
      >
        <${Icon} name="gitBranch" size=${14} class="muted" />
        <span class="truncate"
          >${tree.branch ?? (tree.head ? t('changes.detachedAt', tree.head) : t('changes.noCommitYet'))}</span
        >
        <${Icon} name="chevronDown" size=${12} class="muted" />
      </button>
      <span class="xxs muted truncate grow" title=${where}>${where}</span>
      <button
        class="icon-btn"
        title=${t('changes.fetch')}
        aria-label=${t('changes.fetch')}
        disabled=${busy !== null}
        onClick=${() => void actOnChanges(t('busy.fetching'), { kind: 'fetch' })}
      >
        <${Icon} name="refreshCw" size=${14} class=${busy === t('busy.fetching') ? 'spin' : ''} />
      </button>
    </div>
    <${BranchMenu} />
  </div>`
}

const PRIMARY_ICON: Record<PrimaryAction['kind'], IconName> = {
  commit: 'check',
  amend: 'check',
  stageAll: 'plus',
  push: 'arrowUp',
  publish: 'cloudUpload',
  pull: 'arrowDown',
  sync: 'arrowDownUp',
  none: 'check'
}

function primaryLabel(action: PrimaryAction, busy: string | null): string {
  if (busy === t('busy.committing')) return t('changes.committing')
  switch (action.kind) {
    case 'commit':
      return action.count > 0 ? t('changes.commitCount', action.count) : t('changes.commit')
    case 'amend':
      return t('changes.amendButton')
    case 'stageAll':
      return t('changes.stageAllCount', action.count)
    case 'push':
      return t('changes.pushCount', action.count)
    case 'publish':
      return t('changes.publishTo', action.remote)
    case 'pull':
      return t('changes.pullCount', action.count)
    case 'sync':
      return t('changes.sync')
    case 'none':
      return t('changes.commit')
  }
}

/** The commit box: the message, the button that does what comes next, and the rest in its menu. */
function CommitBox({ tree }: { tree: WorkingTree }) {
  const { busy, commitMessage, amend, generatedBy } = useAppState()
  const staged = tree.changes.filter((change) => change.area === 'staged').length
  const conflicts = tree.changes.some((change) => change.area === 'conflict')
  const hasMessage = commitMessage.trim() !== ''
  const canCommit = !conflicts && busy === null && (amend ? !tree.unborn : staged > 0 && hasMessage)
  const canPush = tree.branch !== null && (tree.upstream !== null || tree.pushRemote !== null)
  const commit = (push: boolean) => {
    if (canCommit) void actOnChanges(t('busy.committing'), { kind: 'commit', message: commitMessage, amend, push })
  }
  const action = primaryAction(tree, amend)
  const run = () => {
    switch (action.kind) {
      case 'commit':
      case 'amend':
        return commit(false)
      case 'stageAll':
        return void actOnChanges(t('busy.staging'), {
          kind: 'stage',
          paths: [...new Set(tree.changes.filter((change) => change.area !== 'staged').map((change) => change.path))]
        })
      case 'push':
      case 'publish':
        return void actOnChanges(t('busy.pushing'), { kind: 'push' })
      case 'pull':
        return void actOnChanges(t('busy.pulling'), { kind: 'pull' })
      case 'sync':
        return void actOnChanges(t('busy.syncing'), { kind: 'sync' })
      case 'none':
        return
    }
  }
  const enabled =
    busy === null && (action.kind === 'commit' || action.kind === 'amend' ? canCommit : action.kind !== 'none')
  const publish = tree.branch !== null && tree.upstream === null
  const items: MenuItem[] = [
    {
      kind: 'item',
      icon: 'check',
      label: t('changes.commit'),
      run: () => commit(false),
      disabled: !canCommit
    },
    {
      kind: 'item',
      icon: 'arrowUp',
      label: t('changes.commitPush'),
      hint: t('changes.commitPushTitle'),
      run: () => commit(true),
      disabled: !canCommit || !canPush || amend
    },
    {
      kind: 'item',
      label: t('changes.amend'),
      checked: amend,
      run: () => setAmend(!amend),
      disabled: tree.unborn
    },
    { kind: 'separator' },
    {
      kind: 'item',
      icon: publish ? 'cloudUpload' : 'arrowUp',
      label: publish
        ? tree.pushRemote
          ? t('changes.publishTo', tree.pushRemote)
          : t('changes.noRemote')
        : tree.ahead > 0
          ? t('changes.pushCount', tree.ahead)
          : t('changes.push'),
      hint: publish ? t('changes.publishTitle') : t('changes.pushTitle'),
      run: () => void actOnChanges(t('busy.pushing'), { kind: 'push' }),
      disabled: !tree.branch || (publish ? !tree.pushRemote : tree.ahead === 0)
    },
    {
      kind: 'item',
      icon: 'arrowDown',
      label: tree.behind > 0 ? t('changes.pullCount', tree.behind) : t('changes.pull'),
      hint: tree.upstream ? t('changes.pullTitle', tree.upstream) : t('changes.noUpstream'),
      run: () => void actOnChanges(t('busy.pulling'), { kind: 'pull' }),
      disabled: !tree.upstream
    },
    {
      kind: 'item',
      icon: 'arrowDownUp',
      label: t('changes.sync'),
      hint: t('changes.syncTitle'),
      run: () => void actOnChanges(t('busy.syncing'), { kind: 'sync' }),
      disabled: !tree.upstream || (tree.ahead === 0 && tree.behind === 0)
    },
    {
      kind: 'item',
      icon: 'refreshCw',
      label: t('changes.fetch'),
      run: () => void actOnChanges(t('busy.fetching'), { kind: 'fetch' })
    },
    { kind: 'separator' },
    {
      kind: 'item',
      icon: 'archive',
      label: t('changes.stash'),
      run: () => void actOnChanges(t('busy.stashing'), { kind: 'stash', message: '' }),
      disabled: tree.changes.length === 0
    }
  ]
  const generating = busy === t('busy.generating')
  return html`<div class="stack" style="gap:6px">
    <div class="composer-box">
      <textarea
        aria-label=${t('changes.commitMessage')}
        placeholder=${amend ? t('changes.amendPlaceholder') : staged > 0 ? t('changes.messagePlaceholder') : t('changes.stageFirst')}
        value=${commitMessage}
        rows=${2}
        onInput=${(event: Event) => setCommitMessage((event.target as HTMLTextAreaElement).value)}
        onKeyDown=${(event: KeyboardEvent) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            // Ctrl+Shift+Enter commits and pushes, as Commit & Push in the menu
            commit(event.shiftKey && canPush && !amend)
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
    <div class="split">
      <button class="btn primary grow" disabled=${!enabled} onClick=${run} title=${primaryLabel(action, null)}>
        <${Icon} name=${PRIMARY_ICON[action.kind]} size=${14} />
        <span class="truncate">${primaryLabel(action, busy)}</span>
      </button>
      <button
        class="btn primary split-menu"
        aria-haspopup="menu"
        aria-label=${t('changes.moreActions')}
        title=${t('changes.moreActions')}
        disabled=${busy !== null}
        onClick=${() => toggleMenu('commit')}
      >
        <${Icon} name="chevronDown" size=${14} />
      </button>
      <${Menu} id="commit" items=${items} />
    </div>
  </div>`
}

function Stashes({ stashes }: { stashes: StashEntry[] }) {
  const { busy, collapsed } = useAppState()
  const [dropping, setDropping] = useState<string | null>(null)
  if (stashes.length === 0) return null
  return html`<section class="group">
    <${SectionHead} id="stashes" title=${t('changes.stashes')} count=${stashes.length} icon="archive" />
    ${
      collapsed.includes('stashes')
        ? null
        : html`<div class="files">
            ${stashes.map(
              (stash) =>
                html`<div key=${stash.oid}>
                  <div class="file-row">
                    <span class="file-main" style="cursor:default">
                      <${Icon} name="archive" size=${14} class="muted" />
                      <span class="file-text">
                        <span class="file-name">${stash.message || stash.oid.slice(0, 7)}</span>
                        <span class="file-dir"
                          >${[
                            stash.branch ? t('changes.stashOn', stash.branch) : null,
                            stash.date ? ago(stash.date) : null
                          ]
                            .filter(Boolean)
                            .join(' · ')}</span
                        >
                      </span>
                    </span>
                    <span class="row-actions">
                      <button
                        class="icon-btn danger"
                        title=${t('changes.stashDrop')}
                        aria-label=${t('changes.stashDrop')}
                        disabled=${busy !== null}
                        onClick=${() => setDropping(stash.oid)}
                      >
                        <${Icon} name="trash" size=${14} />
                      </button>
                      <button
                        class="icon-btn"
                        title=${t('changes.stashPop')}
                        aria-label=${t('changes.stashPop')}
                        disabled=${busy !== null}
                        onClick=${() => void actOnChanges(t('busy.applyingStash'), { kind: 'stashPop', oid: stash.oid })}
                      >
                        <${Icon} name="undo2" size=${14} />
                      </button>
                    </span>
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
          </div>`
    }
  </section>`
}

function CommitSection({
  id,
  title,
  hint,
  icon,
  commits,
  more
}: {
  id: string
  title: string
  hint: string
  icon: IconName
  commits: CommitRow[]
  more: boolean
}) {
  const { collapsed } = useAppState()
  if (commits.length === 0) return null
  return html`<section class="group">
    <${SectionHead}
      id=${id}
      title=${title}
      hint=${hint}
      icon=${icon}
      count=${more ? `${commits.length}+` : commits.length}
      totals=${totals(commits)}
    />
    ${
      collapsed.includes(id)
        ? null
        : html`<div class="files">
            ${commits.map((commit) => html`<${CommitItem} key=${commit.oid} commit=${commit} />`)}
            ${more ? html`<p class="xxs muted" style="margin:0;padding:2px 6px">${t('commits.more', commits.length)}</p>` : null}
          </div>`
    }
  </section>`
}

function Commits() {
  const { commits, commitsError } = useAppState()
  if (commitsError) return html`<p class="notice danger">${t('commits.couldNotRead', commitsError)}</p>`
  if (!commits) return null
  return html`<${CommitSection}
      id="outgoing"
      title=${t('commits.outgoing')}
      hint=${t('commits.outgoingTitle', commits.against)}
      icon="arrowUp"
      commits=${commits.outgoing}
      more=${commits.outgoingMore}
    />
    ${
      commits.against
        ? html`<${CommitSection}
            id="incoming"
            title=${t('commits.incoming')}
            hint=${t('commits.incomingTitle', commits.against)}
            icon="arrowDown"
            commits=${commits.incoming}
            more=${commits.incomingMore}
          />`
        : null
    }
    <${CommitSection}
      id="recent"
      title=${t('commits.recent')}
      hint=${t('commits.recent')}
      icon="gitCommitHorizontal"
      commits=${commits.recent}
      more=${false}
    />`
}

/** The last merge, while one click can still take it back. */
function UndoMerge() {
  const { mergeUndo, busy } = useAppState()
  if (!mergeUndo) return null
  return html`<div class="notice success row wrap" role="status">
    <${Icon} name="gitMerge" size=${14} />
    <span class="grow">${t('merge.undoHint', names(mergeUndo.merged), mergeUndo.base)}</span>
    <button class="btn sm outline" disabled=${busy !== null} onClick=${() => void undoLastMerge()}>
      <${Icon} name="undo2" size=${14} />${t('merge.undo')}
    </button>
  </div>`
}

function Tree({ tree }: { tree: WorkingTree }) {
  const groups = AREAS.map((area) => ({ area, rows: tree.changes.filter((change) => change.area === area) })).filter(
    (group) => group.rows.length > 0
  )
  return html`<div class="stack" style="gap:10px">
    <${BranchLine} tree=${tree} />
    <${CommitBox} tree=${tree} />
    <${UndoMerge} />
    ${tree.truncated ? html`<p class="notice warning">${t('changes.truncated', tree.changes.length)}</p>` : null}
    <div class="groups">
      ${
        groups.length === 0
          ? html`<div class="empty-state">
              <div class="empty-title">${t('changes.none')}</div>
              <div class="xs muted">${t('changes.noneHint')}</div>
            </div>`
          : groups.map((group) => html`<${Group} key=${group.area} ...${group} />`)
      }
      <${Commits} />
      <${Stashes} stashes=${tree.stashes} />
      ${tree.branch && !tree.unborn ? html`<${BranchesSection} base=${tree.branch} />` : null}
    </div>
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
