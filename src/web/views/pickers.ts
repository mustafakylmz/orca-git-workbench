// The panel's header on every tab: the repository (the project's worktree shown) and its branch, side by
// side as two compact buttons. Each opens its own list over the page, searchable when long and walked
// with the arrow keys; Escape or a click outside closes it, and opening one closes the other. Closed,
// neither list takes any room.
import type { WorkingTree } from '../../protocol'
import { t } from '../../i18n'
import { freshness } from '../../ui/format'
import { html, useEffect, useRef, useState } from '../../vendor/preact.mjs'
import { Icon, type IconName } from '../icon'
import { AgentButton, agentWord } from './scm'
import {
  actOnChanges,
  agentAt,
  closePickers,
  currentRepo,
  dismissSwitchNotice,
  loadChanges,
  loadList,
  matchesQuery,
  newBranchName,
  pickTarget,
  stepPick,
  switchTo,
  toggleBranchMenu,
  togglePicker,
  useAppState,
  worktreeLabel
} from '../store'

/** A list this long or longer gets a search field. */
const SEARCH_FROM = 7

type Pick = {
  key: string
  primary: string
  secondary?: string
  side?: unknown
  icon: IconName
  iconClass?: string
  current?: boolean
  disabled?: boolean
  title?: string
  /** A button of its own beside the row. */
  beside?: unknown
  run: () => void
}

const note = (text: string) => html`<p class="xs muted" style="margin:0;padding:6px 8px">${text}</p>`

/** A picker's list over the page: a search field when it is long, the arrow keys, Enter and Escape. */
function PickList({
  label,
  picks,
  waiting,
  extra,
  search = false
}: {
  label: string
  picks: Pick[] | null
  /** Shown instead of the rows while they are read, or when reading them failed. */
  waiting?: unknown
  /** Rows built from what was typed, such as creating the branch it names. */
  extra?: (query: string) => Pick[]
  search?: boolean
}) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(-1)
  const ref = useRef<HTMLDivElement>(null)
  const searching = search || (picks?.length ?? 0) >= SEARCH_FROM
  const shown = [
    ...(extra ? extra(query) : []),
    ...(picks ?? []).filter((pick) => matchesQuery(query, pick.primary, pick.secondary))
  ]
  const usable = shown.filter((pick) => !pick.disabled)
  useEffect(() => {
    const root = ref.current
    const field = root?.querySelector<HTMLInputElement>('input')
    if (field) field.focus()
    else root?.querySelector<HTMLButtonElement>('.list-row:not(:disabled)')?.focus()
  }, [searching, picks === null])
  useEffect(() => setActive(-1), [query])
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('.list-row.active')?.scrollIntoView({ block: 'nearest' })
  }, [active])
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = stepPick(active, usable.length, event.key === 'ArrowDown' ? 1 : -1)
      setActive(next)
      // without a search field the focus walks the rows themselves
      if (!searching) ref.current?.querySelectorAll<HTMLButtonElement>('.list-row:not(:disabled)')[next]?.focus()
    } else if (event.key === 'Enter' && searching) {
      // a row with the focus (reached with Tab) takes Enter as its own click
      if (event.target instanceof HTMLElement && event.target.closest('.list-row')) return
      event.preventDefault()
      // nothing walked to yet: the first row that matches what was typed, as a click on it
      const pick = usable[active] ?? (usable.length === 1 || query.trim() ? usable[0] : undefined)
      pick?.run()
    }
  }
  return html`<div ref=${ref} class="pick-pop" onKeyDown=${onKey}>
    ${
      searching
        ? html`<input
            class="pick-search"
            aria-label=${label}
            placeholder=${t('picker.filter')}
            value=${query}
            onInput=${(event: Event) => setQuery((event.target as HTMLInputElement).value)}
          />`
        : null
    }
    ${
      picks === null
        ? waiting
        : html`<div class="list pick-list" role="listbox" aria-label=${label}>
            ${
              shown.length === 0
                ? note(t('picker.noMatch'))
                : shown.map(
                    (pick) =>
                      html`<div key=${pick.key} class="pick-row">
                        <button
                          class=${`list-row${pick.current ? ' current' : ''}${usable[active] === pick ? ' active' : ''}`}
                          role="option"
                          aria-selected=${pick.current === true}
                          disabled=${pick.disabled}
                          title=${pick.title ?? pick.primary}
                          onClick=${pick.run}
                        >
                          <${Icon} name=${pick.icon} size=${14} class=${pick.iconClass ?? 'muted'} />
                          <span class="body">
                            <span class="primary">${pick.primary}</span>
                            ${pick.secondary ? html`<span class="secondary">${pick.secondary}</span>` : null}
                          </span>
                          ${pick.side ? html`<span class="side">${pick.side}</span>` : null}</button
                        >${pick.beside ?? null}
                      </div>`
                  )
            }
          </div>`
    }
  </div>`
}

/** The project's worktrees, the most recently changed first. */
function RepoList() {
  const { changeTargets, changeDir, changes } = useAppState()
  const picks: Pick[] | null = changeTargets
    ? changeTargets.targets.map((target) => {
        const count = target.changes
        const agent = agentAt(target.dir, changes)
        return {
          key: target.dir,
          primary: target.branch ?? (count === null ? target.name : t('changes.detached')),
          secondary: [
            agent ? agentWord(agent) : null,
            target.project,
            target.name !== target.project && target.name !== target.branch ? target.name : null,
            target.focused ? t('changes.focused') : null,
            target.main ? t('changes.mainCheckout') : null,
            target.worker ? t('changes.botWorker', t('bot.state', target.worker.state)) : null,
            target.worker?.chat ?? null
          ]
            .filter(Boolean)
            .join(' · '),
          side: html`${
            count === null
              ? html`<span class="xxs">${t('changes.unreadable')}</span>`
              : count > 0
                ? html`<span class="tag tone-warning">${t('changes.changedCount', count)}</span>`
                : html`<span class="xxs">${t('changes.clean')}</span>`
          }${target.changedAt ? html`<span class="xxs">${freshness(target.changedAt)}</span>` : null}`,
          icon: 'gitBranch' as const,
          iconClass: count ? 'tone-warning' : 'muted',
          current: target.dir === changeDir,
          title: target.dir,
          beside: html`<${AgentButton} dir=${target.dir} state=${agent} />`,
          run: () => pickTarget(target.dir)
        }
      })
    : null
  return html`<${PickList}
    label=${t('changes.pickFolder')}
    picks=${picks}
    waiting=${note(t('changes.readingFolders'))}
  />`
}

/**
 * The local branches to switch to; a name that is no branch yet can be created from HEAD. A branch
 * another worktree has checked out (Git allows one only) opens that worktree instead.
 */
function BranchList() {
  const { branchMenu, busy, changeTargets } = useAppState()
  if (!branchMenu) return null
  const ready = branchMenu !== 'loading' && !('error' in branchMenu) ? branchMenu.branches : null
  const targets = changeTargets?.targets ?? []
  const picks: Pick[] | null = ready
    ? ready.map((branch) => {
        const elsewhere = branch.checkedOutAt && !branch.current ? worktreeLabel(branch.checkedOutAt, targets) : null
        return {
          key: branch.name,
          primary: branch.name,
          secondary: elsewhere ? t('picker.openInWorktree', elsewhere) : undefined,
          side: elsewhere ? html`<${Icon} name="files" size=${12} class="muted" />` : undefined,
          icon: branch.current ? ('check' as const) : ('gitBranch' as const),
          current: branch.current,
          disabled: busy !== null,
          title: elsewhere
            ? `${branch.name}
${t('picker.openInWorktree', branch.checkedOutAt ?? '')}`
            : branch.name,
          run: () => void switchTo(branch.name)
        }
      })
    : null
  const create = (query: string): Pick[] => {
    const name = ready ? newBranchName(query, ready) : null
    return name
      ? [
          {
            key: `+${name}`,
            primary: t('picker.createBranch', name),
            icon: 'plus',
            disabled: busy !== null,
            title: t('changes.createBranch'),
            run: () => void actOnChanges(t('busy.creatingBranch'), { kind: 'createBranch', name })
          }
        ]
      : []
  }
  return html`<${PickList}
    label=${t('changes.switchBranch')}
    picks=${picks}
    search=${true}
    extra=${create}
    waiting=${
      branchMenu === 'loading'
        ? note(t('changes.readingBranches'))
        : html`<p class="notice danger" style="margin:4px">${'error' in branchMenu ? branchMenu.error : ''}</p>`
    }
  />`
}

/** What the last branch switch did, under the header on every tab, with the choice a refusal leaves. */
export function SwitchNotice() {
  const { switchNotice, busy } = useAppState()
  if (!switchNotice) return null
  const { tone, text, stashFor } = switchNotice
  return html`<div
    class=${`notice ${tone} row wrap switch-notice`}
    role=${tone === 'danger' || stashFor ? 'alert' : 'status'}
  >
    <span class="grow">${text}</span>
    ${
      stashFor
        ? html`<button class="btn sm primary" disabled=${busy !== null} onClick=${() => void switchTo(stashFor, true)}>
              ${t('picker.stashAndSwitch')}
            </button>
            <button class="btn sm outline" onClick=${dismissSwitchNotice}>${t('common.cancel')}</button>`
        : html`<button
            class="icon-btn"
            aria-label=${t('common.close')}
            title=${t('common.close')}
            onClick=${dismissSwitchNotice}
          >
            <${Icon} name="x" size=${12} />
          </button>`
    }
  </div>`
}

/** Where the branch stands against its upstream, for the branch button's title. */
function whereText(tree: WorkingTree): string {
  return tree.upstream
    ? tree.ahead || tree.behind
      ? t('changes.aheadBehind', tree.upstream, tree.ahead, tree.behind)
      : t('changes.upToDateWith', tree.upstream)
    : tree.branch
      ? t('changes.notPublished')
      : ''
}

/** The two pickers at the top of every tab, and the refresh of a tab that has no header of its own. */
export function PickerBar() {
  const state = useAppState()
  const { changes, changeTargets, changeDir, pickerOpen, branchMenu, workspace, view, busy, listLoading } = state
  const ref = useRef<HTMLDivElement>(null)
  const open = pickerOpen || branchMenu !== null
  useEffect(() => {
    if (!open) return
    const away = (event: Event) => {
      if (event.target instanceof Node && ref.current?.contains(event.target)) return
      closePickers()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const button = ref.current?.querySelector<HTMLButtonElement>('.pick-btn[aria-expanded="true"]')
      closePickers()
      button?.focus()
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  if (!workspace) return null
  const shown = changeTargets?.targets.find((target) => target.dir === changeDir)
  const tree = changes?.status === 'ready' ? changes : null
  const project = tree?.project ?? shown?.project ?? workspace.displayName
  const branch = tree
    ? (tree.branch ?? (tree.head ? t('changes.detachedAt', tree.head) : t('changes.noCommitYet')))
    : shown?.branch || workspace.branch || '…'
  const where = tree ? whereText(tree) : ''
  const repo = currentRepo()
  const repoTitle = [project, tree?.dir ?? shown?.dir, repo && repo !== project ? repo : null, t('changes.pickFolder')]
    .filter(Boolean)
    .join('\n')
  const onChanges = view.kind === 'changes'
  const onList = view.kind === 'list' || (view.kind === 'workspace' && state.probe?.status === 'none')
  return html`<div ref=${ref} class="pickbar">
    <button
      class="pick-btn"
      aria-haspopup="listbox"
      aria-expanded=${pickerOpen}
      aria-label=${`${t('changes.pickFolder')}: ${project}`}
      title=${repoTitle}
      onClick=${togglePicker}
    >
      <${Icon} name="files" size=${13} class="muted" />
      <span class="truncate">${project}</span>
      <${Icon} name="chevronDown" size=${12} class="muted" />
    </button>
    <button
      class="pick-btn"
      aria-haspopup="listbox"
      aria-expanded=${branchMenu !== null}
      aria-label=${`${t('changes.switchBranch')}: ${branch}`}
      title=${[branch, where, t('changes.switchBranch')].filter(Boolean).join('\n')}
      onClick=${() => void toggleBranchMenu()}
    >
      <${Icon} name="gitBranch" size=${13} class="muted" />
      <span class="truncate">${branch}</span>
      ${
        tree && (tree.ahead > 0 || tree.behind > 0)
          ? html`<span class="xxs muted ahead"
              >${tree.ahead > 0 ? `${tree.ahead}↑` : ''}${tree.behind > 0 ? `${tree.behind}↓` : ''}</span
            >`
          : null
      }
      <${Icon} name="chevronDown" size=${12} class="muted" />
    </button>
    <span class="grow"></span>
    ${
      onChanges
        ? html`<button
            class="icon-btn"
            title=${
              busy
                ? `${busy}...`
                : changes?.status === 'ready'
                  ? `${t('common.refresh')}\n${t('time.updated', freshness(changes.checkedAt))}`
                  : t('common.refresh')
            }
            aria-label=${t('common.refresh')}
            onClick=${() => void loadChanges()}
          >
            <${Icon} name="refreshCw" class=${busy ? 'spin' : ''} />
          </button>`
        : onList
          ? html`<button
              class="icon-btn"
              title=${t('common.refresh')}
              aria-label=${t('common.refresh')}
              disabled=${listLoading}
              onClick=${() => loadList(true)}
            >
              <${Icon} name="refreshCw" class=${listLoading ? 'spin' : ''} />
            </button>`
          : null
    }
    ${pickerOpen ? html`<${RepoList} />` : null} ${branchMenu ? html`<${BranchList} />` : null}
  </div>`
}
