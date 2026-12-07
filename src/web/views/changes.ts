// A worktree's changes, laid out as Orca's Source Control panel lays them out: the branch, a commit
// box whose one main button does what comes next (commit, stage all, push, publish, pull or sync)
// with everything else one menu away, then the changed files grouped as Git groups them. A file opens
// its diff in Orca's main area. What is not daily work (commits, stashes, the other branches and
// merging them) sits below in sections folded shut.
import type { ChangeArea, CommitRow, StashEntry, StashFile, WorkingChange, WorkingTree } from '../../protocol'
import { names, t } from '../../i18n'
import { ago, totals } from '../../ui/format'
import { html, useEffect, useRef, useState } from '../../vendor/preact.mjs'
import { Icon, type IconName } from '../icon'
import {
  actOnChanges,
  agentAt,
  byAge,
  changeKey,
  cleanHint,
  commitShowsFiles,
  generateCommitMessage,
  isFiltering,
  offersFilter,
  openAgentOf,
  openAsk,
  openChange,
  openStash,
  pickTarget,
  primaryAction,
  type PrimaryAction,
  primaryExplain,
  setAmend,
  setChangeFilter,
  setCommitMessage,
  setNewestFirst,
  shownChanges,
  type StagePlan,
  stagePlan,
  startSync,
  toggleMenu,
  toggleSection,
  toggleStash,
  undoLastCommit,
  undoLastMerge,
  useAppState
} from '../store'
import { AskDrawer } from './ask'
import { BranchesSection } from './branches'
import { CreatePull } from './create-pull'
import { KindTabs } from './list'
import {
  ActionButton,
  Age,
  CommitItem,
  FileRow,
  HeldFiles,
  Menu,
  type MenuItem,
  Mostly,
  type RowAction,
  SectionHead,
  Size,
  statusLabel
} from './scm'
import { SyncPreview } from './sync'

const AREAS: ChangeArea[] = ['conflict', 'staged', 'unstaged', 'untracked']
/** A new folder with at most this many files opens with them listed; a larger one opens on a click. */
const FOLDER_OPEN_FILES = 10
/** Names a summary spells out before it says there are more. */
const NAMED = 3

const named = (items: string[]) => items.slice(0, NAMED).join(', ') + (items.length > NAMED ? ', …' : '')

/**
 * What Stage all is about to stage, said before it does when the set is large or surprising: how
 * many files and lines, the new folders that hold most of them, and the nested checkouts left out.
 */
function StageSummary({ plan, onYes, onNo }: { plan: StagePlan; onYes: () => void; onNo: () => void }) {
  const folders = plan.folders.map((folder) => `${folder.path} (${t('changes.fileCount', folder.files)})`)
  return html`<div class="notice warning stack" style="gap:4px;margin:2px 0 6px" role="alert">
    <span>${t('changes.stageSummary', plan.files, plan.added, plan.removed)}</span>
    ${folders.length > 0 ? html`<span class="xs">${t('changes.stageFolders', named(folders))}</span>` : null}
    ${
      plan.leftOut.length > 0
        ? html`<span class="xs">${t('changes.stageLeftOut', plan.leftOut.length, named(plan.leftOut))}</span>`
        : null
    }
    <span class="xs muted">${t('changes.stageListed')}</span>
    <div class="row wrap" style="gap:6px;margin-top:2px">
      <button class="btn sm primary" disabled=${plan.files === 0} onClick=${onYes}>
        ${t('changes.stageFiles', plan.files)}
      </button>
      <button class="btn sm ghost" onClick=${onNo}>${t('common.cancel')}</button>
    </div>
  </div>`
}

/** Stages a plan's files, never its nested checkouts. */
const stageFiles = (plan: StagePlan) => void actOnChanges(t('busy.staging'), { kind: 'stage', paths: plan.paths })

/**
 * Stage all: at once when the set is small and plain, else after its summary; the sections it
 * stages from open, so every file it counts is listed.
 */
function useStageAll(): { plan: StagePlan | null; ask: (rows: WorkingChange[]) => void; close: () => void } {
  const { collapsed, changeFilter } = useAppState()
  const [plan, setPlan] = useState<StagePlan | null>(null)
  // the question was about the files on screen: with others there, it is asked again
  useEffect(() => setPlan(null), [changeFilter])
  return {
    plan,
    ask: (rows) => {
      const next = stagePlan(rows)
      if (!next.confirm) return stageFiles(next)
      for (const area of ['unstaged', 'untracked'] as const) if (collapsed.includes(area)) toggleSection(area)
      setPlan(next)
    },
    close: () => setPlan(null)
  }
}

const nestedLabel = (nested: NonNullable<WorkingChange['nested']>) =>
  [
    nested.kind === 'worktree' ? t('changes.nestedWorktree') : t('changes.nestedRepo'),
    nested.files === null ? null : t('changes.fileCount', nested.files)
  ]
    .filter(Boolean)
    .join(' · ')

/**
 * A worktree or repository inside this one: one row, marked as not the user's edits. Staging it
 * records an embedded repository, so it asks first; it is never deleted from here.
 */
function NestedRow({ change }: { change: WorkingChange }) {
  const { busy } = useAppState()
  const [confirming, setConfirming] = useState(false)
  const name = change.path.replace(/\/$/, '')
  const staged = change.area === 'staged'
  const action: RowAction = staged
    ? {
        icon: 'minus',
        label: t('changes.unstage'),
        run: () => void actOnChanges(t('busy.unstaging'), { kind: 'unstage', paths: [change.path] })
      }
    : { icon: 'plus', label: t('changes.stage'), run: () => setConfirming(true) }
  return html`<div>
    <div class="file-row" title=${staged ? t('changes.nestedStagedTitle', name) : t('changes.nestedTitle', name)}>
      <span class="file-main" style="cursor:default">
        <${Icon} name="folderGit" size=${14} class="muted" />
        <span class="file-text">
          <span class="file-name">${name}/</span>
          <span class="file-dir">${change.nested ? nestedLabel(change.nested) : null}</span>
        </span>
        <span class="tag">${staged ? t('changes.embeddedTag') : t('changes.notYourEdits')}</span>
      </span>
      <span class="row-actions"><${ActionButton} action=${action} disabled=${busy !== null} /></span>
    </div>
    ${
      confirming
        ? html`<${Confirm}
            text=${t('changes.confirmStageNested', name)}
            yes=${t('changes.stageAnyway')}
            onYes=${() => {
              setConfirming(false)
              void actOnChanges(t('busy.staging'), { kind: 'stage', paths: [change.path], nested: true })
            }}
            onNo=${() => setConfirming(false)}
          />`
        : null
    }
  </div>`
}

/** The new folders of a group opened or folded by hand; the others open on their own while they are small. */
type Folders = { isOpen: (folder: string, files: number) => boolean; toggle: (folder: string, open: boolean) => void }

function useFolders(filtering: boolean): Folders {
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  return {
    // what a filter finds is listed, and every folder is as it was once it is cleared
    isOpen: (folder, files) => filtering || (picked[folder] ?? files <= FOLDER_OPEN_FILES),
    toggle: (folder, open) => (filtering ? undefined : setPicked({ ...picked, [folder]: open }))
  }
}

/** A group's files by the new folder that holds them; loose files are in none. */
function byFolder(rows: WorkingChange[]): Map<string, WorkingChange[]> {
  const folders = new Map<string, WorkingChange[]>()
  for (const row of rows) {
    if (!row.folder || row.nested) continue
    const known = folders.get(row.folder)
    if (known) known.push(row)
    else folders.set(row.folder, [row])
  }
  return folders
}

/** A new folder Git tracks nothing in: one row with its file count, and its lines once its files are listed under it. */
function FolderRow({
  folder,
  rows,
  of,
  open,
  onToggle
}: {
  folder: string
  rows: WorkingChange[]
  /** How many files the folder has in all; a filter can show fewer. */
  of: number
  open: boolean
  onToggle: () => void
}) {
  const { busy, changeFilter, newestFirst } = useAppState()
  const filtering = isFiltering(changeFilter)
  const [confirming, setConfirming] = useState(false)
  const paths = rows.map((row) => row.path)
  const sum = totals(rows)
  useEffect(() => setConfirming(false), [changeFilter])
  const stage: RowAction = {
    icon: 'plus',
    label: filtering ? t('changes.stageShown', rows.length) : t('changes.stageFolder'),
    run: () => void actOnChanges(t('busy.staging'), { kind: 'stage', paths })
  }
  // while a filter hides files, only a file's own row deletes
  const actions: RowAction[] = filtering
    ? [stage]
    : [{ icon: 'trash', label: t('changes.deleteFolder'), run: () => setConfirming(true), danger: true }, stage]
  return html`<div>
    <div class="file-row">
      <button
        class="file-main"
        style="padding-left:4px"
        aria-expanded=${open}
        title=${t('changes.folderTitle', folder, rows.length)}
        onClick=${onToggle}
      >
        <${Icon} name="chevronRight" size=${12} class=${`chev muted${open ? ' open' : ''}`} />
        <${Icon} name="folder" size=${14} class="muted" />
        <span class="file-text">
          <span class="file-name">${folder}</span>
          <span class="file-dir"
            >${filtering ? t('changes.shownOf', rows.length, of) : t('changes.newFolder', rows.length)}</span
          >
        </span>
        ${newestFirst && !open ? html`<${Age} at=${byAge(rows)[0]?.writtenAt} />` : null}
        ${open && sum ? html`<${Size} shown=${true} ...${sum} />` : null}
        <span class="file-status tone-success" title=${statusLabel('?')}>U</span>
      </button>
      <span class="row-actions">
        ${actions.map((action) => html`<${ActionButton} action=${action} disabled=${busy !== null} />`)}
      </span>
    </div>
    ${
      confirming
        ? html`<${Confirm}
            text=${t('changes.confirmDeleteMany', rows.length)}
            onYes=${() => {
              setConfirming(false)
              void actOnChanges(t('busy.discarding'), { kind: 'discard', paths })
            }}
            onNo=${() => setConfirming(false)}
          />`
        : null
    }
    ${
      open
        ? html`<div class="files nested">
            ${rows.map((change) => html`<${ChangeRow} key=${change.path} change=${change} />`)}
          </div>`
        : null
    }
  </div>`
}

/** A group's rows as drawn: loose files, new folders as one row each, nested checkouts last. */
function GroupRows({ rows, all, folders }: { rows: WorkingChange[]; all: WorkingChange[]; folders: Folders }) {
  const whole = byFolder(all)
  const out: unknown[] = []
  const held = byFolder(rows)
  for (const row of rows) {
    if (row.nested) continue
    const list = row.folder ? held.get(row.folder) : undefined
    if (!row.folder || !list) {
      out.push(html`<${ChangeRow} key=${`${row.area}:${row.path}`} change=${row} />`)
      continue
    }
    // the folder stands where its first file would
    if (list[0] !== row) continue
    const folder = row.folder
    const open = folders.isOpen(folder, list.length)
    out.push(
      html`<${FolderRow}
        key=${`folder:${folder}`}
        folder=${folder}
        rows=${list}
        of=${whole.get(folder)?.length ?? list.length}
        open=${open}
        onToggle=${() => folders.toggle(folder, !open)}
      />`
    )
  }
  for (const row of rows)
    if (row.nested) out.push(html`<${NestedRow} key=${`${row.area}:${row.path}`} change=${row} />`)
  return html`${out}`
}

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

/** The worktrees a file also has uncommitted edits in: a click shows the one, or lists them when there are several. */
function AlsoIn({ change }: { change: WorkingChange }) {
  const { changes, menu: openMenu } = useAppState()
  const listed = changes?.status === 'ready' ? (changes.alsoIn ?? []) : []
  const worktrees = (change.alsoIn ?? []).flatMap((place) => listed[place] ?? [])
  if (worktrees.length === 0) return null
  const [only] = worktrees
  const menu = `also:${change.area}:${change.path}`
  const several = worktrees.length > 1
  return html`<span class="also">
    <button
      class="tag also-tag"
      aria-haspopup=${several ? 'menu' : undefined}
      aria-expanded=${several ? openMenu === menu : undefined}
      title=${t('changes.alsoInTitle', names(worktrees.map((each) => each.name)))}
      onClick=${() => (several ? toggleMenu(menu) : pickTarget(only!.dir))}
    >
      <span class="truncate"
        >${several ? t('changes.alsoInMany', worktrees.length) : t('changes.alsoIn', only!.name)}</span
      >
    </button>
    <${Menu}
      id=${menu}
      items=${worktrees.map((each) => ({
        kind: 'item' as const,
        icon: 'folderGit' as const,
        label: each.name,
        hint: each.dir,
        run: () => pickTarget(each.dir)
      }))}
    />
  </span>`
}

function ChangeRow({ change }: { change: WorkingChange }) {
  const { busy, newestFirst, changes } = useAppState()
  const ask: RowAction = {
    icon: 'messageCircleQuestion',
    label: t('ask.file'),
    run: () => void openAsk(changeKey(change), [change.path])
  }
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
      writtenAt=${newestFirst ? change.writtenAt : undefined}
      tag=${change.alsoIn ? html`<${AlsoIn} change=${change} />` : null}
      actions=${[ask, ...rowActions(change, () => setConfirming(true))]}
      disabled=${busy !== null}
    />
    ${
      // on a line of its own: it never takes room from the name or from the worktree tag
      change.split
        ? html`<button
            class="row-note"
            tabindex="-1"
            title=${t('changes.splitTitle')}
            onClick=${() => void openChange(change)}
          >
            <span class="tag">${change.area === 'staged' ? t('changes.splitStaged') : t('changes.splitUnstaged')}</span>
          </button>`
        : null
    }
    <${AskDrawer} askKey=${changeKey(change)} dir=${changes?.status === 'ready' ? changes.dir : ''} />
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

/**
 * One of Git's groups. While a filter is on, `rows` are the files it leaves on screen, all of them
 * listed: staging and unstaging act on exactly those and say how many, and nothing is discarded or
 * deleted but from a file's own row.
 */
function Group({ area, rows, all }: { area: ChangeArea; rows: WorkingChange[]; all: WorkingChange[] }) {
  const { busy, collapsed, changeFilter } = useAppState()
  const filtering = isFiltering(changeFilter)
  const [confirming, setConfirming] = useState(false)
  useEffect(() => setConfirming(false), [changeFilter])
  const stageAll = useStageAll()
  // a nested checkout is counted apart: it is not a file of this one
  const files = rows.filter((row) => !row.nested)
  const nested = rows.length - files.length
  const ofAll = all.filter((row) => !row.nested).length
  const folders = useFolders(filtering)
  // a folded folder hides files the total would count
  const allListed = [...byFolder(rows)].every(([folder, held]) => folders.isOpen(folder, held.length))
  const paths = files.map((row) => row.path)
  const actions: RowAction[] = filtering
    ? area === 'conflict' || files.length === 0
      ? []
      : area === 'staged'
        ? [
            {
              icon: 'minus',
              label: t('changes.unstageShown', files.length),
              run: () => void actOnChanges(t('busy.unstaging'), { kind: 'unstage', paths })
            }
          ]
        : [{ icon: 'plus', label: t('changes.stageShown', files.length), run: () => stageAll.ask(rows) }]
    : area === 'staged'
      ? [
          {
            icon: 'minus',
            label: t('changes.unstageAll'),
            run: () => void actOnChanges(t('busy.unstaging'), { kind: 'unstage', paths: rows.map((row) => row.path) })
          }
        ]
      : area === 'conflict' || files.length === 0
        ? []
        : [
            {
              icon: area === 'untracked' ? 'trash' : 'undo2',
              label: area === 'untracked' ? t('changes.deleteAllUntracked') : t('changes.discardAll'),
              run: () => {
                // the files it would throw away are in sight while it asks
                if (collapsed.includes(area)) toggleSection(area)
                setConfirming(true)
              },
              danger: true
            },
            { icon: 'plus', label: t('changes.stageAll'), run: () => stageAll.ask(rows) }
          ]
  return html`<section class="group">
    <${SectionHead}
      id=${area}
      title=${t(`changes.section.${area}`)}
      hint=${t(`changes.hint.${area}`)}
      count=${filtering ? t('changes.shownOf', files.length, ofAll) : files.length > 0 || nested === 0 ? files.length : null}
      note=${nested > 0 ? t('changes.nestedCount', nested) : null}
      totals=${allListed ? totals(files) : null}
      actions=${actions}
      disabled=${busy !== null}
      locked=${filtering}
    />
    ${
      stageAll.plan
        ? html`<${StageSummary}
            plan=${stageAll.plan}
            onYes=${() => {
              const plan = stageAll.plan!
              stageAll.close()
              stageFiles(plan)
            }}
            onNo=${stageAll.close}
          />`
        : null
    }
    ${
      confirming && !filtering
        ? html`<${Confirm}
            text=${area === 'untracked' ? t('changes.confirmDeleteMany', files.length) : t('changes.confirmDiscardMany', files.length)}
            onYes=${() => {
              setConfirming(false)
              void actOnChanges(t('busy.discarding'), { kind: 'discard', paths })
            }}
            onNo=${() => setConfirming(false)}
          />`
        : null
    }
    ${
      !filtering && collapsed.includes(area)
        ? null
        : html`<${Mostly} rows=${files} onOpen=${(row: WorkingChange) => void openChange(row)} />
            <div class="files"><${GroupRows} rows=${rows} all=${all} folders=${folders} /></div>`
    }
  </section>`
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
      return busy === t('busy.syncing') ? `${busy}...` : t('changes.sync')
    case 'none':
      return t('changes.commit')
  }
}

/** The commit box: the message, the button that does what comes next, and the rest in its menu. */
function CommitBox({ tree }: { tree: WorkingTree }) {
  const { busy, commitMessage, amend, generatedBy, changeFilter, newestFirst } = useAppState()
  const staged = tree.changes.filter((change) => change.area === 'staged').length
  const conflicts = tree.changes.some((change) => change.area === 'conflict')
  const hasMessage = commitMessage.trim() !== ''
  const canCommit = !conflicts && busy === null && (amend ? !tree.unborn : staged > 0 && hasMessage)
  const canPush = tree.branch !== null && (tree.upstream !== null || tree.pushRemote !== null)
  const commit = (push: boolean) => {
    if (canCommit) void actOnChanges(t('busy.committing'), { kind: 'commit', message: commitMessage, amend, push })
  }
  const action = primaryAction(tree, amend)
  const stageAll = useStageAll()
  // with a filter on, the button stages what is on screen, as the groups do
  const shown = shownChanges(tree.changes, changeFilter)
  const filesOf = (rows: WorkingChange[]) => [...new Set(rows.filter((row) => !row.nested).map((row) => row.path))]
  const allFiles = filesOf(tree.changes)
  const asked = filesOf(shown)
  const stageShown = action.kind === 'stageAll' && isFiltering(changeFilter) ? stagePlan(shown).files : null
  const run = () => {
    switch (action.kind) {
      case 'commit':
      case 'amend':
        return commit(false)
      case 'stageAll':
        return stageAll.ask(shown)
      case 'push':
      case 'publish':
        return void actOnChanges(t('busy.pushing'), { kind: 'push' })
      case 'pull':
        return void actOnChanges(t('busy.pulling'), { kind: 'pull' })
      case 'sync':
        return void startSync()
      case 'none':
        return
    }
  }
  const enabled =
    busy === null &&
    stageShown !== 0 &&
    (action.kind === 'commit' || action.kind === 'amend' ? canCommit : action.kind !== 'none')
  const publish = tree.branch !== null && tree.upstream === null
  const items: MenuItem[] = [
    {
      kind: 'item',
      icon: 'check',
      label: t('changes.commit'),
      hint: t('changes.commitTitle'),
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
      hint: t('changes.amendTitle'),
      checked: amend,
      run: () => setAmend(!amend),
      disabled: tree.unborn
    },
    {
      kind: 'item',
      icon: 'undo2',
      label: t('changes.undoCommit'),
      hint: t('changes.undoCommitTitle'),
      run: () => void undoLastCommit(),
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
      run: () => void startSync(),
      disabled: !tree.upstream || (tree.ahead === 0 && tree.behind === 0)
    },
    {
      kind: 'item',
      icon: 'refreshCw',
      label: t('changes.fetch'),
      hint: t('changes.fetchTitle'),
      run: () => void actOnChanges(t('busy.fetching'), { kind: 'fetch' })
    },
    { kind: 'separator' },
    {
      kind: 'item',
      icon: 'archive',
      label: t('changes.stash'),
      hint: t('changes.stashTitle'),
      run: () => void actOnChanges(t('busy.stashing'), { kind: 'stash', message: '' }),
      disabled: tree.changes.length === 0
    },
    { kind: 'separator' },
    {
      kind: 'item',
      icon: 'messageCircleQuestion',
      label: asked.length < allFiles.length ? t('ask.shown', asked.length) : t('ask.all'),
      hint: t('ask.allTitle'),
      run: () => void openAsk('all', asked),
      disabled: asked.length === 0
    },
    {
      kind: 'item',
      label: t('changes.newestFirst'),
      hint: t('changes.newestFirstTitle'),
      checked: newestFirst,
      run: () => setNewestFirst(!newestFirst)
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
      <button
        class="btn primary grow"
        disabled=${!enabled}
        onClick=${run}
        title=${stageShown !== null && action.kind === 'stageAll' ? t('changes.explainStageShown', stageShown, action.count - stageShown) : primaryExplain(action, tree)}
      >
        <${Icon} name=${PRIMARY_ICON[action.kind]} size=${14} />
        <span class="truncate"
          >${stageShown !== null ? t('changes.stageShown', stageShown) : primaryLabel(action, busy)}</span
        >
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
    <${AskDrawer} askKey="all" dir=${tree.dir} />
    ${
      stageAll.plan
        ? html`<${StageSummary}
            plan=${stageAll.plan}
            onYes=${() => {
              const plan = stageAll.plan!
              stageAll.close()
              stageFiles(plan)
            }}
            onNo=${stageAll.close}
          />`
        : null
    }
  </div>`
}

const stashName = (stash: StashEntry) => stash.message || stash.oid.slice(0, 7)

/**
 * One stash, opened like a commit to the files it holds. Dropping it cannot be undone: it opens the
 * files and names them in the question, which waits until they are read.
 */
function StashRow({ stash }: { stash: StashEntry }) {
  const { busy, openStashes, stashFiles } = useAppState()
  const [dropping, setDropping] = useState(false)
  const open = openStashes.includes(stash.oid)
  const read = stashFiles[stash.oid]
  const failed = read !== undefined && read !== 'loading' && 'error' in read ? read.error : null
  const held = read !== undefined && read !== 'loading' && !('error' in read) ? read : null
  const note = (text: string) => html`<p class="xs muted" style="margin:0;padding:4px 6px 4px 26px">${text}</p>`
  const actions: RowAction[] = [
    {
      icon: 'trash',
      label: t('changes.stashDrop'),
      danger: true,
      run: () => {
        setDropping(true)
        void openStash(stash.oid)
      }
    },
    {
      icon: 'undo2',
      label: t('changes.stashPop'),
      run: () => void actOnChanges(t('busy.applyingStash'), { kind: 'stashPop', oid: stash.oid })
    }
  ]
  const where = [stash.branch ? t('changes.stashOn', stash.branch) : null, stash.date ? ago(stash.date) : null]
  return html`<div>
    <div class="file-row stash">
      <button
        class="file-main"
        style="padding-left:4px"
        aria-expanded=${open}
        title=${stashName(stash)}
        onClick=${() => toggleStash(stash.oid)}
      >
        <${Icon} name="chevronRight" size=${12} class=${`chev muted${open ? ' open' : ''}`} />
        <${Icon} name="archive" size=${14} class="muted" />
        <span class="file-text">
          <span class="file-name">${stashName(stash)}</span>
          <span class="file-dir">${where.filter(Boolean).join(' · ')}</span>
        </span>
        ${held ? html`<${Size} shown=${open} files=${held.fileCount} ...${totals(held.files) ?? {}} />` : null}
      </button>
      <span class="row-actions">
        ${actions.map((action) => html`<${ActionButton} action=${action} disabled=${busy !== null} />`)}
      </span>
    </div>
    ${
      dropping && (held || failed)
        ? html`<${Confirm}
            text=${
              held && held.files.length > 0
                ? t(
                    'changes.confirmStashDropFiles',
                    stashName(stash),
                    held.fileCount,
                    named(held.files.map((file) => file.path.slice(file.path.lastIndexOf('/') + 1)))
                  )
                : t('changes.confirmStashDrop', stashName(stash))
            }
            yes=${t('changes.stashDrop')}
            onYes=${() => {
              setDropping(false)
              void actOnChanges(t('busy.droppingStash'), { kind: 'stashDrop', oid: stash.oid })
            }}
            onNo=${() => setDropping(false)}
          />`
        : null
    }
    ${
      !open
        ? null
        : failed
          ? html`<p class="notice danger">${failed}</p>`
          : !held
            ? note(t('common.loadingDiff'))
            : held.files.length === 0
              ? note(t('commits.noFiles'))
              : html`<${HeldFiles}
                  files=${held.files}
                  cut=${held.fileCount > held.files.length}
                  oidOf=${(file: StashFile) => file.holder}
                />`
    }
  </div>`
}

function Stashes({ stashes }: { stashes: StashEntry[] }) {
  const { collapsed } = useAppState()
  if (stashes.length === 0) return null
  return html`<section class="group">
    <${SectionHead} id="stashes" title=${t('changes.stashes')} count=${stashes.length} icon="archive" />
    ${
      collapsed.includes('stashes')
        ? null
        : html`<div class="files">
            ${stashes.map((stash) => html`<${StashRow} key=${stash.oid} stash=${stash} />`)}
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
  const state = useAppState()
  const { collapsed } = state
  if (commits.length === 0) return null
  return html`<section class="group">
    <${SectionHead}
      id=${id}
      title=${title}
      hint=${hint}
      icon=${icon}
      count=${more ? `${commits.length}+` : commits.length}
      totals=${commits.every((commit) => commitShowsFiles(commit.oid, state)) ? totals(commits) : null}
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

/**
 * While an agent is at work in the folder shown: what is listed may not be final. It says where the
 * agent works, never that the changes are its own.
 */
function AgentHere({ tree }: { tree: WorkingTree }) {
  if (agentAt(tree.dir, tree) !== 'working') return null
  return html`<div class="agent-here" role="status">
    <${Icon} name="bot" size=${13} class="tone-success" />
    <span class="grow">${t('agent.workingHere')}</span>
    <button class="btn ghost sm" onClick=${() => void openAgentOf(tree.dir)}>${t('pr.openAgent')}</button>
  </div>`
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

/** Finds files in a long list by any part of their path; Escape or the cross shows them all again. */
function FilterBar({ found }: { found: number }) {
  const { changeFilter, newestFirst } = useAppState()
  return html`<div class="filter-bar">
    <span class="filter-field">
      <${Icon} name="search" size=${13} class="muted" />
      <input
        aria-label=${t('changes.findFile')}
        placeholder=${t('changes.findFile')}
        value=${changeFilter}
        onInput=${(event: Event) => setChangeFilter((event.target as HTMLInputElement).value)}
        onKeyDown=${(event: KeyboardEvent) => {
          if (event.key === 'Escape') setChangeFilter('')
        }}
      />
      ${
        changeFilter
          ? html`<button
              class="icon-btn"
              title=${t('changes.clearFilter')}
              aria-label=${t('changes.clearFilter')}
              onClick=${() => setChangeFilter('')}
            >
              <${Icon} name="x" size=${13} />
            </button>`
          : null
      }
    </span>
    <button
      class=${`icon-btn${newestFirst ? ' on' : ''}`}
      aria-pressed=${newestFirst}
      aria-label=${t('changes.newestFirst')}
      title=${`${t('changes.newestFirst')}\n${t('changes.newestFirstTitle')}`}
      onClick=${() => setNewestFirst(!newestFirst)}
    >
      <${Icon} name="clock" size=${14} />
    </button>
    ${found === 0 ? html`<span class="xs muted" role="status">${t('changes.noneFound')}</span>` : null}
  </div>`
}

/** The changes in the order chosen. Newest first, they hold still while the pointer is over them. */
function useOrder(all: WorkingChange[]): { changes: WorkingChange[]; over: (on: boolean) => void } {
  const { newestFirst } = useAppState()
  const [held, setHeld] = useState(false)
  const order = useRef<string[]>([])
  const changes = newestFirst ? byAge(all, held ? (order.current ?? []) : []) : all
  order.current = newestFirst ? changes.map(changeKey) : []
  return { changes, over: setHeld }
}

function Tree({ tree }: { tree: WorkingTree }) {
  const { changeFilter, pullForm } = useAppState()
  const { changes, over } = useOrder(tree.changes)
  const shown = shownChanges(changes, changeFilter)
  const groups = AREAS.map((area) => ({
    area,
    rows: shown.filter((change) => change.area === area),
    all: changes.filter((change) => change.area === area)
  })).filter((group) => group.all.length > 0)
  return html`<div class="stack" style="gap:10px">
    <${CommitBox} tree=${tree} />
    <${SyncPreview} tree=${tree} />
    <${UndoMerge} />
    <${AgentHere} tree=${tree} />
    ${tree.truncated ? html`<p class="notice warning">${t('changes.truncated', tree.changes.length)}</p>` : null}
    ${
      // a form being filled in stays when a file changes meanwhile
      groups.length > 0 && pullForm ? html`<${CreatePull} />` : null
    }
    ${offersFilter(tree.changes, changeFilter) ? html`<${FilterBar} found=${shown.length} />` : null}
    <div class="groups" onMouseEnter=${() => over(true)} onMouseLeave=${() => over(false)}>
      ${
        groups.length === 0
          ? html`<div class="empty-state">
              <div class="empty-title">${t('changes.none')}</div>
              <div class="xs muted">${cleanHint(tree)}</div>
              <div style="margin-top:8px"><${CreatePull} /></div>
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
  const { changes, changesError, workspace, notice, busy } = useAppState()
  return html`<div class="stack" style="padding-top:8px">
    <${KindTabs} active="changes" />
    ${
      notice?.undoCommit
        ? html`<div class=${`notice ${notice.tone} row wrap`} role="status">
            <span class="grow">${notice.text}</span>
            <button
              class="btn sm outline"
              title=${t('changes.undoCommitTitle')}
              disabled=${busy !== null}
              onClick=${() => void undoLastCommit()}
            >
              <${Icon} name="undo2" size=${14} />${t('changes.undo')}
            </button>
          </div>`
        : notice
          ? html`<p class=${`notice ${notice.tone}`} role="status">${notice.text}</p>`
          : null
    }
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
            : html`<${Tree} key=${changes.dir} tree=${changes} />`
    }
  </div>`
}
