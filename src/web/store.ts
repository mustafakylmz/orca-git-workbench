// The panel's state and everything that changes it. Views read it through useAppState and call
// these functions; nothing else writes it.
import type {
  Action,
  BotContext,
  FixRecipient,
  AgentQuestion,
  AgentState,
  AgentRunState,
  AskRecipient,
  BranchCommits,
  BranchDetail,
  BranchOverview,
  ChangeAction,
  ChangeArea,
  ChangesScope,
  ChangeTarget,
  CommitFile,
  DiffPage,
  LocalBranch,
  MergedWorktree,
  MergePlan,
  MergeUndo,
  ChangedFile,
  FixTarget,
  Inbox,
  Issue,
  IssueAction,
  ListKind,
  Mention,
  Probe,
  PullPlan,
  PullRequest,
  PullState,
  RemovalCheck,
  RepoPulls,
  StashContents,
  SyncPlan,
  WorkingChange,
  WorkingTree,
  WorkingTreeAnswer,
  WorkspaceRef
} from '../protocol'
import { currentLang, setLang, t } from '../i18n'
import { questionAbout } from '../ui/agent-text'
import { errorText, type Tone } from '../ui/format'
import { useEffect, useReducer } from '../vendor/preact.mjs'

/** Where the panel stands: the workspace's own PR, its repository's list, or a PR or issue picked from it. */
export type View =
  | { kind: 'workspace' }
  | { kind: 'list' }
  | { kind: 'pr'; repo: string; number: number }
  | { kind: 'issue'; repo: string; number: number }
  /** The focused workspace's uncommitted changes, as Orca's Source Control shows them. */
  | { kind: 'changes' }

/** A diff shown in place, as the pages read so far; `more` while the next one is on its way. */
export type ChangeDiff = (DiffPage & { more?: boolean }) | { error: string } | 'loading'

export type FixDraft = {
  /** Which "Fix with agent" button opened it: one drawer at a time. */
  key: string
  target: FixTarget
  text: string
  loading: boolean
  /** Who can take it: agents in a terminal, and in a bot's context the bot. */
  recipients: FixRecipient[] | null
  /** The recipient picked, by its key. */
  to: string | null
  error: string | null
}

/** The pull request being filled in; nothing reaches GitHub before it is confirmed. */
export type PullForm = {
  /** Null while GitHub is asked, also when another target was picked. */
  plan: PullPlan | null
  title: string
  body: string
  draft: boolean
  error: string | null
}

/** A question about changed files, being written; nothing is sent before Send is pressed. */
export type AskDraft = {
  /** What opened it, a file's row or the commit menu: one at a time. */
  key: string
  /** The files it is about. */
  paths: string[]
  text: string
  /** The agents of the folder shown; null while they are read. */
  recipients: AskRecipient[] | null
  to: string | null
  error: string | null
}

export type State = {
  view: View
  workspace: WorkspaceRef | null
  /** What the workspace's branch has: its PR, or none and the repository it belongs to. */
  probe: Probe | null
  probeError: string | null
  pr: PullRequest | null
  /** The issue on screen, when the view is one. */
  issue: Issue | null
  /** When GitHub last confirmed what the panel shows, for the "Updated" cue beside Refresh. */
  checkedAt: number | null
  loadError: string | null
  tab: string
  busy: string | null
  /** Orca focuses another workspace before a removal answers, so it is tied to its workspace, not the panel. */
  removing: WorkspaceRef[]
  /** `undoCommit`: the notice of a commit just made, with the button that takes it back. */
  notice: { tone: Tone; text: string; undoCommit?: boolean } | null
  files: { list: ChangedFile[]; truncated: boolean } | { error: string } | null
  patches: Record<string, string | null | 'loading'>
  fix: FixDraft | null
  listState: PullState
  /** Whether the repository list shows pull requests or issues. */
  listKind: ListKind
  pulls: { key: string; data: RepoPulls } | null
  inbox: Inbox | null
  listError: string | null
  listLoading: boolean
  /** A full page or a forced check is on its way: the refresh icon turns, nothing else moves. */
  refreshing: boolean
  /** The PRs and issues the focused worktree's agents named, newest first. */
  mentions: Mention[]
  /** When the list last showed them: what came after counts as new on the back button. */
  mentionsReadAt: number
  /** The questions the focused worktree's agents wait on that name a pull request or an issue. */
  questions: AgentQuestion[]
  /** The agent working on a pull request, by `owner/repo#N`: a terminal of the worktree on its branch. */
  agent: { key: string; terminalId: string; asking: boolean } | null
  /** The bot the focused workspace belongs to, and the pull requests its work and items link. */
  bot: BotContext | null
  /** A repository picked among a bot's, in place of the one its first project or chat gives. */
  repoPick: string | null
  /** The images of the page in reading order, and the one shown full size. */
  lightbox: { urls: string[]; index: number } | null
  /** The focused workspace's working tree, read again while the Changes view is on screen. */
  changes: WorkingTreeAnswer | null
  changesError: string | null
  /** Diffs shown in place (a commit's or another branch's file), by `diffKey`. */
  diffs: Record<string, ChangeDiff>
  openDiffs: string[]
  /** The Changes tab's sections folded shut. */
  collapsed: string[]
  /** The menu open in the Changes tab, if any. */
  menu: string | null
  /** Every other branch and worktree against the shown folder's branch, while their section is open. */
  branches: BranchOverview | null
  branchesError: string | null
  openBranches: string[]
  branchDetails: Record<string, BranchDetail | { error: string } | 'loading'>
  /** The branches picked to merge. */
  selectedBranches: string[]
  /** The merge preview on screen. */
  mergePlan: MergePlan | { error: string } | 'loading' | null
  /** What Sync found when both sides have new commits, until it is combined or closed. */
  syncPlan: SyncPlan | null
  /** The last merge, while one click can still take it back. */
  mergeUndo: MergeUndo | null
  ask: AskDraft | null
  /** Whether a pull request can be offered for the folder shown, as it stood when asked. */
  pullOffer: { key: string; at: number; offer: boolean } | null
  pullForm: PullForm | null
  /** The merged worktree asked to be removed, one at a time: what speaks against it, once looked for. */
  removal: { tree: MergedWorktree; check: RemovalCheck | null; error: string | null } | null
  /** Changed files are listed by when they were last written, each with its age. */
  newestFirst: boolean
  /** What is typed in the Changes tab's filter; empty shows every file. */
  changeFilter: string
  commitMessage: string
  /** The folders the Changes tab can show, as the worker last listed them, and when. */
  changeTargets: { targets: ChangeTarget[]; selected: string | null; at: number } | null
  /** The folder the Changes tab shows: picked in the header, else the worker's default. */
  changeDir: string | null
  /** The header's worktree picker is open. */
  pickerOpen: boolean
  commits: BranchCommits | null
  commitsError: string | null
  /** Commits opened to their files, by oid. */
  openCommits: string[]
  commitFiles: Record<string, { files: CommitFile[]; truncated: boolean } | { error: string } | 'loading'>
  /** Stashes opened to their files, by commit, and what each holds. */
  openStashes: string[]
  stashFiles: Record<string, StashContents | { error: string } | 'loading'>
  /** The commit box amends the last commit instead of making a new one. */
  amend: boolean
  /** The agent that wrote the message in the commit box, until it is edited or committed. */
  generatedBy: string | null
  /** The branch menu: closed, reading, or the local branches. */
  branchMenu: null | 'loading' | { branches: LocalBranch[] } | { error: string }
  /**
   * What the last branch switch did, under the header on every tab; `stashFor` names the branch a
   * switch refused for the uncommitted changes, which stashing them would reach.
   */
  switchNotice: { tone: Tone; text: string; stashFor?: string } | null
}

let state: State = {
  // Changes is the first tab, and the one the panel opens on
  view: { kind: 'changes' },
  workspace: null,
  probe: null,
  probeError: null,
  pr: null,
  issue: null,
  checkedAt: null,
  loadError: null,
  tab: 'conversation',
  busy: null,
  removing: [],
  notice: null,
  files: null,
  patches: {},
  fix: null,
  listState: 'open',
  listKind: 'pr',
  pulls: null,
  inbox: null,
  listError: null,
  listLoading: false,
  refreshing: false,
  mentions: [],
  mentionsReadAt: 0,
  questions: [],
  agent: null,
  bot: null,
  repoPick: null,
  lightbox: null,
  changes: null,
  changesError: null,
  diffs: {},
  openDiffs: [],
  collapsed: ['recent', 'stashes', 'branches'],
  menu: null,
  branches: null,
  branchesError: null,
  openBranches: [],
  branchDetails: {},
  selectedBranches: [],
  mergePlan: null,
  syncPlan: null,
  mergeUndo: null,
  ask: null,
  pullOffer: null,
  pullForm: null,
  removal: null,
  newestFirst: false,
  changeFilter: '',
  commitMessage: '',
  changeTargets: null,
  changeDir: null,
  pickerOpen: false,
  commits: null,
  commitsError: null,
  openCommits: [],
  commitFiles: {},
  openStashes: [],
  stashFiles: {},
  amend: false,
  generatedBy: null,
  branchMenu: null,
  switchNotice: null
}

const listeners = new Set<() => void>()

export const getState = (): State => state

export function setState(patch: Partial<State> | ((current: State) => Partial<State>)): void {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }
  for (const listener of listeners) listener()
}

/** Re-renders the calling view whenever the state changes. */
export function useAppState(): State {
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const listener = () => rerender(0)
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }, [])
  return state
}

const request = orca.plugin.request

const frameLocale = () => (typeof orca.locale === 'string' ? orca.locale : '')

/** Follows Orca's UI language: the frame's `orca.locale` is read again on each call. Answers whether it changed. */
export function syncLang(): boolean {
  const changed = setLang(frameLocale())
  if (typeof document !== 'undefined') document.documentElement.lang = currentLang()
  return changed
}

/**
 * The worker writes notices and errors shown here, so it hears the language too: on every poll,
 * since a reloaded worker starts in English and Orca sends the panel no event for it.
 */
export function tellWorkerLang(): void {
  void Promise.resolve()
    .then(() => request('locale.set', { locale: frameLocale() }))
    .catch(() => undefined)
}

export function openExternal(url: string): void {
  if (/^(https?:|mailto:)/i.test(url)) void orca.shell?.openExternal(url)
}

let loadedFingerprint: string | null = null
let loadedKey: string | null = null

const keyOf = (p: { repo: string; number: number }) => `${p.repo}#${p.number}`

/** The repository the list shows: the picked PR's or issue's, else the workspace's. */
export function currentRepo(): string | null {
  const view = state.view
  if (view.kind === 'pr' || view.kind === 'issue') return view.repo
  return state.repoPick ?? state.probe?.repo ?? null
}

/** The workspace branch's PR, when it has one, so the list can lead back to it. */
export function workspacePullRequest(): { repo: string; number: number } | null {
  return state.probe?.status === 'found' ? { repo: state.probe.repo, number: state.probe.number } : null
}

/** The list is on screen: asked for, or standing in for a missing workspace or PR. */
export function showsList(): boolean {
  if (state.view.kind === 'list') return true
  // the Changes tab needs a workspace: without one the list stands in
  if (state.view.kind === 'changes') return !state.workspace
  return state.view.kind === 'workspace' && (!state.workspace || state.probe?.status === 'none')
}

function displayedKey(): string | null {
  if (state.view.kind === 'pr') return keyOf(state.view)
  const own = workspacePullRequest()
  return state.view.kind === 'workspace' && own ? keyOf(own) : null
}

function resetPullRequest(): void {
  setState({
    pr: null,
    checkedAt: null,
    loadError: null,
    files: null,
    patches: {},
    fix: null,
    notice: null,
    tab: 'conversation',
    lightbox: null
  })
  loadedFingerprint = null
  loadedKey = null
}

let inFlight = 0
/** Counts the fetches behind the refresh icon's turn, so overlapping ones keep it turning. */
async function refreshingWhile<T>(work: () => Promise<T>): Promise<T> {
  inFlight++
  setState({ refreshing: true })
  try {
    return await work()
  } finally {
    inFlight--
    if (inFlight === 0) setState({ refreshing: false })
  }
}

/** Shows the PR's page; answers the fingerprint of the state it shows, null when none is shown. */
async function load(repo: string, number: number): Promise<string | null> {
  try {
    const { pr: next, fingerprint } = await refreshingWhile(() =>
      request('pr.get', { repo, number }, { timeoutMs: 60_000 })
    )
    // the user moved to another PR while this one loaded
    if (displayedKey() !== keyOf(next)) return null
    const samePr = loadedKey === keyOf(next)
    setState({ pr: next, loadError: null, ...(samePr ? {} : { files: null, patches: {} }) })
    loadedKey = keyOf(next)
    if (samePr && state.files) void loadFiles(true)
    return fingerprint
  } catch (error) {
    setState({ loadError: errorText(error) })
    return null
  }
}

async function refreshDisplayed(probe: Probe, force: boolean): Promise<void> {
  if (probe.status !== 'found') return
  if (force || probe.fingerprint !== loadedFingerprint || keyOf(probe) !== loadedKey) {
    loadedFingerprint = probe.fingerprint
    await load(probe.repo, probe.number)
  }
}

/**
 * Asks the worker whether what the panel shows changed; the full page is fetched only when its
 * fingerprint did. Returns how long to wait before asking again.
 */
export async function check(force: boolean, maxAgeMs: number | null = null): Promise<number> {
  return force ? refreshingWhile(() => probeShown(true)) : probeShown(false, maxAgeMs)
}

/** Issues carry no fingerprint to compare: the open one is fetched again at this pace. */
const ISSUE_RECHECK_MS = 60_000

async function loadIssue(view: Extract<View, { kind: 'issue' }>): Promise<number> {
  try {
    const issue = await request('issue.get', { repo: view.repo, number: view.number }, { timeoutMs: 60_000 })
    if (state.view !== view) return 0
    setState({ issue, checkedAt: Date.now(), loadError: null })
  } catch (error) {
    if (state.view === view) setState({ loadError: errorText(error) })
  }
  return ISSUE_RECHECK_MS
}

async function probeShown(force: boolean, maxAgeMs: number | null = null): Promise<number> {
  const view = state.view
  if (view.kind === 'issue') return loadIssue(view)
  try {
    if (view.kind === 'pr') {
      // a PR not on screen yet is fetched beside its probe rather than after it
      const early = loadedKey === keyOf(view) ? null : load(view.repo, view.number)
      const answer = await request('pr.probe', { target: view, force, maxAgeMs }, { timeoutMs: 60_000 })
      if (state.view !== view) return 0
      if (early) {
        // a cached page can predate what the probe just read: then it is fetched again
        loadedFingerprint = await early
        await refreshDisplayed(answer, false)
      } else await refreshDisplayed(answer, force)
      setState({ probeError: null, checkedAt: answer.checkedAt })
      return answer.nextCheckMs
    }
    const workspace = state.workspace
    if (!workspace) return 15_000
    const answer = await request(
      'pr.probe',
      { target: { kind: 'workspace', workspace }, force, maxAgeMs },
      { timeoutMs: 60_000 }
    )
    // the focus moved while GitHub answered: this answer describes a worktree no longer shown
    if (state.workspace !== workspace) return 0
    setState({ probe: answer, probeError: null, checkedAt: answer.checkedAt })
    if (state.view.kind !== 'workspace') return Math.max(answer.nextCheckMs, 30_000)
    if (answer.status === 'none') resetPullRequest()
    else {
      // the page that came with the probe draws now, with nothing left to fetch
      if (answer.page) {
        const samePr = loadedKey === keyOf(answer)
        setState({ pr: answer.page, loadError: null, ...(samePr ? {} : { files: null, patches: {} }) })
        loadedKey = keyOf(answer)
        loadedFingerprint = answer.fingerprint
      }
      await refreshDisplayed(answer, force)
    }
    if (state.workspace === workspace) rememberVisit()
    return answer.nextCheckMs
  } catch (error) {
    setState({ probeError: errorText(error) })
    return 30_000
  }
}

/**
 * The focused chat, on an Orca whose context names it (`activeAgent`, after host API 1.10): a bot's
 * chats then each pick their own repository, pull requests and mentions. On an older Orca nothing
 * is added, and a bot's chats read as one, its home: the chat is never guessed.
 */
export function focusedChatOf(context: object): { chat?: string | null } {
  if (!('activeAgent' in context)) return {}
  const active = (context as { activeAgent?: { surface?: string; orcaSessionId?: string | null } | null }).activeAgent
  if (active === undefined) return {}
  return { chat: active?.surface === 'chat' ? (active.orcaSessionId ?? null) : null }
}

/**
 * Whether two contexts are the same worktree. Every repository's main checkout reads as branch
 * `main` named `main`, so its terminals tell them apart: a terminal opening or closing keeps one in
 * common, a switch to another worktree keeps none.
 */
export function sameWorkspace(a: WorkspaceRef | null, b: WorkspaceRef | null): boolean {
  if (!a || !b) return a === b
  if (a.branch !== b.branch || a.displayName !== b.displayName) return false
  // a bot's chats share its home: another chat, once Orca names it, is another place to show
  if ((a.chat ?? null) !== (b.chat ?? null)) return false
  if (a.terminalIds.length === 0 || b.terminalIds.length === 0) {
    // two folders used through chats alone can share a name: only their ids tell them apart
    const sameId = !a.id || !b.id || a.id === b.id
    return sameId && a.terminalIds.length === b.terminalIds.length
  }
  return a.terminalIds.some((id) => b.terminalIds.includes(id))
}

/**
 * What the panel last showed for each worktree it visited: going back to one draws it at once,
 * and the next probe only confirms or refreshes it.
 */
type Visit = { ref: WorkspaceRef; probe: Probe; pr: PullRequest | null; checkedAt: number | null }
const visits: Visit[] = []
const VISITS = 24

function rememberVisit(): void {
  const { workspace, probe, pr, checkedAt, view } = state
  if (!workspace || !probe || view.kind !== 'workspace') return
  const shown = probe.status === 'found' && pr && !pr.partial && keyOf(pr) === keyOf(probe) ? pr : null
  const index = visits.findIndex((visit) => sameWorkspace(visit.ref, workspace))
  if (index >= 0) visits.splice(index, 1)
  visits.unshift({ ref: workspace, probe, pr: shown, checkedAt })
  visits.length = Math.min(visits.length, VISITS)
}

export function setWorkspace(next: WorkspaceRef | null): boolean {
  const previous = state.workspace
  const moved = !sameWorkspace(previous, next)
  if (moved) rememberVisit()
  setState({ workspace: next })
  if (moved) {
    resetPullRequest()
    // another chat of the same bot keeps the bot drawn while it is read again; another workspace does not
    const sameHome = previous?.id != null && previous.id === next?.id
    setState({
      mentions: [],
      mentionsReadAt: Date.now(),
      questions: [],
      repoPick: null,
      ...(sameHome ? {} : { bot: null })
    })
    setState({
      changeTargets: null,
      changeDir: null,
      pickerOpen: false,
      commitMessage: '',
      generatedBy: null,
      // a branch switch in the focused worktree comes back as another branch of the same workspace: what it did stays
      ...(sameHome ? {} : { switchNotice: null })
    })
    resetFolder()
    const visit = next ? visits.find((each) => sameWorkspace(each.ref, next)) : undefined
    // the Changes view follows the focus: it is what one watches while switching between agents
    const view: View = state.view.kind === 'changes' ? state.view : { kind: 'workspace' }
    setState({ view, probe: visit?.probe ?? null, probeError: null })
    if (visit?.pr && visit.probe.status === 'found') {
      setState({ pr: visit.pr, checkedAt: visit.checkedAt })
      loadedKey = keyOf(visit.pr)
      loadedFingerprint = visit.probe.fingerprint
    } else if (next) void drawCached(next)
  }
  return moved
}

/**
 * A worktree the panel never showed may still have its PR in the worker's cache, prefetched or
 * read for another panel: it draws at once, and the probe that follows only refetches a change.
 */
async function drawCached(workspace: WorkspaceRef): Promise<void> {
  try {
    const cached = await request('pr.cached', { workspace })
    // the probe got there first, or the focus moved on
    if (!cached || state.workspace !== workspace || state.view.kind !== 'workspace') return
    if (state.pr || loadedKey || loadedFingerprint) return
    setState({ pr: cached.pr })
    loadedKey = keyOf(cached.pr)
    loadedFingerprint = cached.fingerprint
  } catch {
    // a hint: without it the probe draws the page as before
  }
}

/** The repository's list, of pull requests or issues: a back button leads to the kind it came from. */
export function showList(kind: ListKind = state.listKind): void {
  setState({ view: { kind: 'list' }, listKind: kind, mentionsReadAt: Date.now() })
  void loadList()
  void loadPullOffer(true)
}

/** Opens an issue in the panel; what it showed before stays until the new one arrives. */
export function showIssue(repo: string, number: number): void {
  const same = state.issue && keyOf(state.issue) === keyOf({ repo, number })
  setState({
    view: { kind: 'issue', repo, number },
    notice: null,
    loadError: null,
    ...(same ? {} : { issue: null, checkedAt: null })
  })
  void check(true)
}

/** Opens a PR in the panel: the workspace's own one goes back to the workspace view. */
export function showPullRequest(repo: string, number: number): void {
  const own = workspacePullRequest()
  const view: View =
    own && keyOf(own) === keyOf({ repo, number }) ? { kind: 'workspace' } : { kind: 'pr', repo, number }
  if (loadedKey !== keyOf({ repo, number })) resetPullRequest()
  setState({ view })
  void check(true)
}

export function showWorkspace(): void {
  const own = workspacePullRequest()
  if (!own || loadedKey !== keyOf(own)) resetPullRequest()
  setState({ view: { kind: 'workspace' } })
  void check(true)
}

/** Runs one write through the worker, then refreshes the page so it shows the result. */
export async function act(label: string, action: Action): Promise<boolean> {
  const pr = state.pr
  if (!pr || state.busy) return false
  setState({ busy: label, notice: null })
  try {
    const { message } = await request('pr.action', { repo: pr.repo, number: pr.number, action }, { timeoutMs: 90_000 })
    if (message) setState({ notice: { tone: 'success', text: message } })
    await check(true)
    return true
  } catch (error) {
    setState({ notice: { tone: 'danger', text: errorText(error) } })
    return false
  } finally {
    setState({ busy: null })
  }
}

export async function openInOrca(repo: string, number: number): Promise<void> {
  setState({ busy: t('busy.openingInOrca'), notice: null })
  try {
    const { message } = await request('inbox.open', { repo, number }, { timeoutMs: 120_000 })
    setState({ notice: { tone: 'success', text: message } })
  } catch (error) {
    setState({ notice: { tone: 'danger', text: errorText(error) } })
  } finally {
    setState({ busy: null })
  }
}

/** Deletes the focused workspace once its PR is merged; Orca then focuses another one. */
export async function removeWorkspace(): Promise<void> {
  const ref = state.workspace
  if (state.view.kind !== 'workspace' || !ref || isRemoving(ref)) return
  setState({ removing: [...state.removing, ref], notice: null })
  try {
    await request('workspace.remove', { workspace: ref }, { timeoutMs: 120_000 })
  } catch (error) {
    // the focus has usually moved on: the name says which workspace failed
    setState({ notice: { tone: 'danger', text: t('store.couldNotDelete', ref.displayName, errorText(error)) } })
  }
  setState({ removing: state.removing.filter((each) => each !== ref) })
}

export function isRemoving(ref: WorkspaceRef | null): boolean {
  return state.removing.some((each) => sameWorkspace(each, ref))
}

/** Opens a file of the workspace's own PR in Orca's editor; a picked PR's branch is not checked out here. */
export async function openFile(path: string, line: number | null = null): Promise<void> {
  if (state.view.kind !== 'workspace' || !state.workspace) return
  try {
    await request('file.open', { workspace: state.workspace, path, line })
  } catch (error) {
    setState({ notice: { tone: 'danger', text: errorText(error) } })
  }
}

/** Runs one write on the issue on screen, then fetches it again to show the result. */
export async function actOnIssue(label: string, action: IssueAction): Promise<boolean> {
  const issue = state.issue
  if (!issue || state.busy) return false
  setState({ busy: label, notice: null })
  try {
    const { message } = await request(
      'issue.action',
      { repo: issue.repo, number: issue.number, action },
      { timeoutMs: 90_000 }
    )
    if (message) setState({ notice: { tone: 'success', text: message } })
    await check(true)
    return true
  } catch (error) {
    setState({ notice: { tone: 'danger', text: errorText(error) } })
    return false
  } finally {
    setState({ busy: null })
  }
}

/** A reaction on whatever is on screen: a reaction names its subject, so both paths take it. */
export function react(subjectId: string, content: string, add: boolean): Promise<boolean> {
  const action = { kind: 'react' as const, subjectId, content, add }
  return state.view.kind === 'issue' ? actOnIssue('', action) : act('', action)
}

let filesHead: string | null = null

export async function loadFiles(force = false): Promise<void> {
  const pr = state.pr
  if (!pr || (state.files && !force)) return
  try {
    const answer = await request('pr.files', { repo: pr.repo, number: pr.number }, { timeoutMs: 90_000 })
    // open diffs stay while the head commit holds; a new push makes them stale
    const sameHead = filesHead === pr.headOid
    filesHead = pr.headOid
    setState({ files: { list: answer.files, truncated: answer.truncated }, ...(sameHead ? {} : { patches: {} }) })
  } catch (error) {
    setState({ files: { error: errorText(error) } })
  }
}

export async function loadPatch(filename: string): Promise<void> {
  const pr = state.pr
  if (!pr || filename in state.patches) return
  setState((s) => ({ patches: { ...s.patches, [filename]: 'loading' } }))
  try {
    const { patch } = await request('pr.patch', { repo: pr.repo, number: pr.number, filename })
    setState((s) => ({ patches: { ...s.patches, [filename]: patch } }))
  } catch {
    setState((s) => ({ patches: { ...s.patches, [filename]: null } }))
  }
}

/** The focused workspace's agents in a terminal, the most recently active first. */
async function readAgents(): Promise<FixRecipient[]> {
  const { agents } = await orca.host.call('agents.list')
  return agents
    .filter((agent): agent is typeof agent & { terminalId: string } => agent.terminalId !== null)
    .sort((a, b) => b.stateStartedAt - a.stateStartedAt)
    .map((agent) => ({
      kind: 'terminal' as const,
      key: `terminal:${agent.terminalId}`,
      terminalId: agent.terminalId,
      workspaceId: null,
      label: agent.title ?? agent.agent ?? t('store.agent'),
      state: agent.state
    }))
}

/**
 * Who can take a fix: the agents in the worktree on the pull request's branch (a bot's worker's
 * among them), the focused workspace's own, then the bot whose context this is.
 */
export function mergeRecipients(fromWorker: FixRecipient[], focused: FixRecipient[]): FixRecipient[] {
  const terminals = fromWorker.filter((each) => each.kind === 'terminal')
  const bots = fromWorker.filter((each) => each.kind === 'bot')
  const keys = new Set(terminals.map((each) => each.key))
  return [...terminals, ...focused.filter((each) => !keys.has(each.key)), ...bots]
}

/** Opens the "Fix with agent" drawer: the drafted message to read and edit, and who receives it. */
export async function openFix(key: string, target: FixTarget): Promise<void> {
  const pr = state.pr
  if (!pr) return
  if (state.fix?.key === key) return setState({ fix: null })
  setState({ fix: { key, target, text: '', loading: true, recipients: null, to: null, error: null } })
  const workspace = state.workspace
  const [prompt, fromWorker, focused] = await Promise.allSettled([
    request('pr.fixPrompt', { repo: pr.repo, number: pr.number, target }, { timeoutMs: 90_000 }),
    workspace
      ? request(
          'fix.recipients',
          { workspace, repo: pr.repo, number: pr.number, headRefName: pr.headRefName },
          { timeoutMs: 60_000 }
        ).then((answer) => answer.recipients)
      : Promise.resolve([]),
    readAgents()
  ])
  setState((s) => {
    if (s.fix?.key !== key) return {}
    const list = mergeRecipients(
      fromWorker.status === 'fulfilled' ? fromWorker.value : [],
      focused.status === 'fulfilled' ? focused.value : []
    )
    return {
      fix: {
        ...s.fix,
        loading: false,
        text: prompt.status === 'fulfilled' ? prompt.value.text : '',
        error: prompt.status === 'rejected' ? errorText(prompt.reason) : null,
        recipients: list,
        to: list[0]?.key ?? null
      }
    }
  })
}

export function editFix(patch: Partial<FixDraft>): void {
  setState((s) => (s.fix ? { fix: { ...s.fix, ...patch } } : {}))
}

/** The recipient the drawer has picked. */
export function fixRecipient(draft: FixDraft | null = state.fix): FixRecipient | null {
  return draft?.recipients?.find((each) => each.key === draft.to) ?? null
}

/**
 * An agent began to wait for an answer, or got it: the open fix says so, and its message can go or not.
 * Any other change is left to Send, which shows it first, so no warning appears under a click.
 */
export function agentMoved(terminalId: string | undefined, now: AgentRunState): void {
  const moved = (each: FixRecipient) =>
    each.kind === 'terminal' && each.terminalId === terminalId && needsAnswer(each) !== needsAnswer({ state: now })
  if (!state.fix?.recipients?.some(moved)) return
  editFix({
    recipients: state.fix.recipients.map((each) => (moved(each) ? { ...each, state: now } : each) as FixRecipient)
  })
}

/** Sends the fix. As with a question, an agent whose state changed since it was shown gets nothing yet. */
export async function sendFix(): Promise<void> {
  const draft = state.fix
  const pr = state.pr
  const to = fixRecipient(draft)
  if (!draft || !pr || !to || !draft.text.trim() || state.busy) return
  if (to.kind === 'terminal' && needsAnswer(to)) return
  setState({ busy: to.kind === 'bot' ? t('busy.handingOff') : t('busy.sendingToAgent') })
  try {
    if (to.kind === 'bot') {
      if (!state.workspace) throw new Error(t('common.noWorkspace'))
      const { message } = await request(
        'bot.handoff',
        {
          workspace: state.workspace,
          repo: pr.repo,
          number: pr.number,
          headRefName: pr.headRefName,
          key: to.key,
          text: draft.text
        },
        { timeoutMs: 60_000 }
      )
      setState({ fix: null, notice: { tone: 'success', text: message } })
    } else {
      const { terminalId, workspaceId, state: seen } = to
      const { sent, state: now } = await request(
        'agent.send',
        { terminalId, workspaceId, text: draft.text, seen },
        { timeoutMs: 60_000 }
      )
      if (sent) setState({ fix: null, notice: { tone: 'success', text: t('store.sent') } })
      else
        setState((s) => {
          if (s.fix?.key !== draft.key) return {}
          const recipients = s.fix.recipients?.map((each) => (each.key === to.key ? { ...to, state: now } : each))
          return { fix: { ...s.fix, recipients: recipients ?? null, error: t('ask.changed') } }
        })
    }
  } catch (error) {
    editFix({ error: errorText(error) })
  } finally {
    setState({ busy: null })
  }
}

/** Reads which bot the focused workspace belongs to; a failed read leaves the last answer on screen. */
export async function loadBot(): Promise<void> {
  const workspace = state.workspace
  if (!workspace) return setState({ bot: null })
  try {
    const bot = await request('bot.context', { workspace }, { timeoutMs: 60_000 })
    if (state.workspace === workspace) setState({ bot })
  } catch {
    // a hint like mentions: the panel works the same without it
  }
}

/** The repositories a bot's list can show: its projects', then those its pull requests are on. */
export function botRepos(bot: BotContext | null = state.bot): string[] {
  if (!bot) return []
  const seen = new Set<string>()
  return [...bot.repos, ...bot.pulls.map((pull) => pull.repo)].filter((repo) => {
    const key = repo.toLowerCase()
    return !seen.has(key) && seen.add(key)
  })
}

/** Lists another of the bot's repositories. */
export function pickRepo(repo: string): void {
  setState({ repoPick: repo, view: { kind: 'list' } })
  void loadList()
}

/** The bot's pull request a row names, when it is one of the bot's. */
export function botPullOf(item: { repo: string; number: number }): BotContext['pulls'][number] | null {
  const key = keyOf(item).toLowerCase()
  return state.bot?.pulls.find((pull) => keyOf(pull).toLowerCase() === key) ?? null
}

const listKey = (repo: string) => `${repo}|${state.listKind}|${state.listState}`
/** Each repository's list as last seen, shown at once while it refetches. */
const lists = new Map<string, RepoPulls>()

export function shownPulls(): RepoPulls | null {
  const repo = currentRepo()
  if (!repo) return null
  const key = listKey(repo)
  return state.pulls?.key === key ? state.pulls.data : (lists.get(key) ?? null)
}

/** Keeps what is on screen until the new answer arrives, so the list never blanks while it refetches. */
export async function loadList(force = false): Promise<void> {
  const repo = currentRepo()
  setState({ listLoading: true })
  try {
    if (!repo) {
      setState({ inbox: await request('inbox.get', { force }, { timeoutMs: 60_000 }) })
    } else {
      const key = listKey(repo)
      const cached = lists.get(key)
      if (cached && state.pulls?.key !== key) setState({ pulls: { key, data: cached } })
      const data = await request(
        'repo.list',
        { repo, state: state.listState, kind: state.listKind },
        { timeoutMs: 60_000 }
      )
      lists.set(key, data)
      if (listKey(repo) === key) setState({ pulls: { key, data } })
    }
    setState({ listError: null })
  } catch (error) {
    setState({ listError: errorText(error) })
  } finally {
    setState({ listLoading: false })
  }
}

export function setListState(listState: PullState): void {
  setState({ listState })
  void loadList()
}

export function setListKind(listKind: ListKind): void {
  setState({ listKind })
  void loadList()
  void loadPullOffer(true)
}

/** Each image is fetched once per panel run; the signed query changes, the path does not. */
const images = new Map<string, Promise<string>>()
/** Three downloads at a time: a PR's screenshots arrive together instead of one after another. */
const IMAGE_LANES = 3
let running = 0
const waiting: (() => void)[] = []

async function inLane<T>(work: () => Promise<T>): Promise<T> {
  if (running >= IMAGE_LANES) await new Promise<void>((resolve) => waiting.push(resolve))
  running++
  try {
    return await work()
  } finally {
    running--
    waiting.shift()?.()
  }
}

/** Images already in hand, so a redraw puts them back at once instead of through an empty frame. */
const loaded = new Map<string, string>()
export const imageKey = (url: string) => url.split('?')[0] ?? url
export const loadedImage = (url: string) => loaded.get(imageKey(url)) ?? null

export function imageData(url: string): Promise<string> {
  const key = imageKey(url)
  let pending = images.get(key)
  if (!pending) {
    pending = inLane(() => request('pr.image', { url }, { timeoutMs: 60_000 })).then((answer) => {
      loaded.set(key, answer.dataUrl)
      return answer.dataUrl
    })
    pending.catch(() => images.delete(key))
    images.set(key, pending)
  }
  return pending
}

export function openLightbox(urls: string[], index: number): void {
  setState({ lightbox: { urls, index } })
}

export function moveLightbox(step: number): void {
  setState((s) =>
    s.lightbox
      ? {
          lightbox: {
            ...s.lightbox,
            index: (s.lightbox.index + step + s.lightbox.urls.length) % s.lightbox.urls.length
          }
        }
      : {}
  )
}

export function closeLightbox(): void {
  setState({ lightbox: null })
}

/** The mentions worth a row: the worktree's own PR is already the panel's main view. */
export function shownMentions(): Mention[] {
  const own = workspacePullRequest()
  return state.mentions.filter((mention) => !own || keyOf(mention) !== keyOf(own))
}

/** The mentioned rows by `owner/repo#N`, lower-cased as list keys compare. */
export function mentionedKeys(): Set<string> {
  return new Set(shownMentions().map((mention) => keyOf(mention).toLowerCase()))
}

/** Mentions that arrived since the list last showed them, for the back button's count. */
export function newMentions(): number {
  return shownMentions().filter((mention) => mention.seenAt > state.mentionsReadAt).length
}

/** Reads what the focused workspace's terminals show and its chats say; called when an agent ends a turn. */
export async function scanMentions(): Promise<void> {
  const workspace = state.workspace
  if (!workspace) return
  try {
    const { mentions } = await request('mentions.scan', { workspace }, { timeoutMs: 60_000 })
    // a terminal renamed meanwhile, as an agent at work does to its own, is still the same workspace
    if (!sameWorkspace(state.workspace, workspace)) return
    setState({ mentions, ...(showsList() ? { mentionsReadAt: Date.now() } : {}) })
  } catch {
    // mentions are a hint: a failed read leaves the last ones on screen
  }
}

/** The waiting question that names each row, by `owner/repo#N` lower-cased as list keys compare. */
export function askedKeys(): Map<string, AgentQuestion> {
  const asked = new Map<string, AgentQuestion>()
  // newest first: the latest question about a row is the one it shows
  for (const question of state.questions) {
    for (const item of question.items) {
      const key = keyOf(item).toLowerCase()
      if (!asked.has(key)) asked.set(key, question)
    }
  }
  return asked
}

/** Reads the questions the focused worktree's agents wait on; the worker says when one comes or goes. */
export async function loadQuestions(): Promise<void> {
  const workspace = state.workspace
  if (!workspace || workspace.terminalIds.length === 0) return
  try {
    const { questions } = await request('questions.get', { workspace })
    if (state.workspace === workspace) setState({ questions })
  } catch {
    // like mentions, a hint: a failed read leaves the last ones on screen
  }
}

/** Finds the agent working on the pull request on screen; none when no worktree in Orca is on its branch. */
export async function findAgent(pr: { repo: string; number: number; headRefName: string }): Promise<void> {
  const key = keyOf(pr)
  try {
    const found = await request('pr.agent', { repo: pr.repo, number: pr.number, headRefName: pr.headRefName })
    setState({ agent: found.terminalId ? { key, terminalId: found.terminalId, asking: found.asking } : null })
  } catch {
    // the button is a shortcut: without an answer it stays as it was
  }
}

/** Shows that agent's terminal in Orca, which then focuses its workspace. */
export async function openAgent(terminalId: string): Promise<void> {
  try {
    await request('agent.open', { terminalId })
  } catch (error) {
    setState({ agent: null, notice: { tone: 'danger', text: t('store.couldNotOpenAgent', errorText(error)) } })
  }
}

/** What an agent does in a folder, as the last read of the working tree found it; null when Orca does not say. */
export function agentAt(dir: string, changes: WorkingTreeAnswer | null = state.changes): AgentState | null {
  if (changes?.status !== 'ready') return null
  return changes.agents?.find((each) => sameDir(each.dir, dir))?.state ?? null
}

/** Shows the agent of a folder in Orca, which then focuses its workspace. */
export async function openAgentOf(dir: string): Promise<void> {
  const workspace = state.workspace
  if (!workspace) return
  closePickers()
  try {
    const { opened } = await request('agent.openIn', { workspace, dir }, { timeoutMs: 30_000 })
    if (!opened) setState({ switchNotice: { tone: 'warning', text: t('agent.notOpened') } })
  } catch (error) {
    setState({ switchNotice: { tone: 'danger', text: t('store.couldNotOpenAgent', errorText(error)) } })
  }
}

/** Looks whether a merged branch's worktree can go, and only then asks; another one asked about takes its place. */
export async function askRemoval(tree: MergedWorktree): Promise<void> {
  const scope = scopeOf()
  if (!scope || state.busy) return
  setState({ removal: { tree, check: null, error: null }, notice: null })
  const found = await request(
    'worktree.check',
    { ...scope, branch: tree.branch, target: tree.dir },
    { timeoutMs: 180_000 }
  ).then(
    (check) => ({ check }),
    (error: unknown) => ({ error: errorText(error) })
  )
  if (stillShows(scope)) setState((s) => (s.removal?.tree === tree ? { removal: { ...s.removal, ...found } } : {}))
}

export function closeRemoval(): void {
  setState({ removal: null })
}

/** Removes the worktree the question names; the worker looks at everything again and may still refuse. */
export async function confirmRemoval(): Promise<boolean> {
  const scope = scopeOf()
  const asked = state.removal
  if (!scope || !asked?.check || asked.check.blockers.length > 0 || asked.error || state.busy) return false
  const { branch, dir: target } = asked.tree
  setState({ busy: t('busy.removingWorktree'), notice: null })
  let removed = false
  try {
    const { message } = await request('worktree.remove', { ...scope, branch, target }, { timeoutMs: 300_000 })
    removed = true
    if (stillShows(scope)) setState({ removal: null, notice: { tone: 'success', text: message } })
  } catch (error) {
    if (stillShows(scope)) setState({ removal: { ...asked, error: errorText(error) } })
  } finally {
    setState({ busy: null })
  }
  void loadBranches()
  void loadTargets()
  return removed
}

/** How long GitHub's answer that a branch has no pull request is good for. */
const OFFER_MAX_AGE_MS = 60_000

/** Where creating a pull request can be offered: a clean folder in Changes, or the list of pull requests. */
function offersPull(): WorkingTree | null {
  const tree = state.changes
  if (tree?.status !== 'ready' || !tree.branch || tree.unborn || !tree.upstream) return null
  if (state.view.kind === 'changes') return tree.changes.length === 0 ? tree : null
  return showsList() && state.listKind === 'pr' ? tree : null
}

/**
 * Asks whether the branch shown lacks a pull request, when that would be offered and is not known yet.
 * Coming to the list asks again (`entering`); the worker answers from memory while that is recent.
 */
export async function loadPullOffer(entering = false): Promise<void> {
  const tree = offersPull()
  const scope = scopeOf()
  if (!tree || !scope) return
  const key = [tree.dir, tree.branch, tree.upstream, tree.head, tree.ahead].join('|')
  if (!entering && state.pullOffer?.key === key && Date.now() - state.pullOffer.at < OFFER_MAX_AGE_MS) return
  const known = state.pullOffer?.key === key && state.pullOffer.offer
  setState({ pullOffer: { key, at: Date.now(), offer: known } })
  const { offer } = await request('pull.offer', scope, { timeoutMs: 60_000 }).catch(() => ({ offer: false }))
  if (stillShows(scope))
    setState((s) => (s.pullOffer?.key === key ? { pullOffer: { key, at: Date.now(), offer } } : {}))
}

/** Reads what the pull request would hold, for another repository or target branch when one is picked. */
export async function planPull(picked: { target?: string; base?: string } = {}): Promise<void> {
  const scope = scopeOf()
  if (!scope) return
  const before = state.pullForm
  setState({ pullForm: { ...(before ?? { title: '', body: '', draft: true }), plan: null, error: null } })
  try {
    const plan = await request('pull.plan', { ...scope, ...picked }, { timeoutMs: 90_000 })
    if (!stillShows(scope)) return
    // words already there stay; only an untouched form takes the commits'
    setState((s) =>
      s.pullForm
        ? {
            pullForm: { ...s.pullForm, plan, title: s.pullForm.title || plan.title, body: s.pullForm.body || plan.body }
          }
        : {}
    )
  } catch (error) {
    // the form as it was comes back, with the reason
    if (stillShows(scope))
      setState((s) =>
        s.pullForm ? { pullForm: { ...s.pullForm, plan: before?.plan ?? null, error: errorText(error) } } : {}
      )
  }
}

export function editPull(patch: Partial<Pick<PullForm, 'title' | 'body' | 'draft'>>): void {
  setState((s) => (s.pullForm ? { pullForm: { ...s.pullForm, ...patch } } : {}))
}

export function closePull(): void {
  setState({ pullForm: null })
}

/** Opens the pull request as the form shows it, then shows it in the panel; one that exists by now is shown instead. */
export async function createPull(): Promise<boolean> {
  const scope = scopeOf()
  const form = state.pullForm
  if (!scope || !form?.plan || form.plan.blocked || !form.title.trim() || state.busy) return false
  const { target, base, headOid } = form.plan
  const { title, body, draft } = form
  setState({ busy: t('busy.creatingPull'), notice: null, pullForm: { ...form, error: null } })
  try {
    const made = await request(
      'pull.create',
      { ...scope, target, base, headOid, title, body, draft },
      { timeoutMs: 120_000 }
    )
    if (!stillShows(scope)) return true
    setState({ pullForm: null, pullOffer: null })
    showPullRequest(made.repo, made.number)
    const text =
      made.status === 'created' ? t('pull.created', made.number, made.repo) : t('pull.exists', made.number, made.repo)
    setState({ notice: { tone: made.status === 'created' ? 'success' : 'warning', text } })
    return true
  } catch (error) {
    if (stillShows(scope)) setState((s) => (s.pullForm ? { pullForm: { ...s.pullForm, error: errorText(error) } } : {}))
    return false
  } finally {
    setState({ busy: null })
  }
}

/** Opens a drafted question about these files under what asked for it, or closes it again. */
export async function openAsk(key: string, paths: string[]): Promise<void> {
  if (state.ask?.key === key) return setState({ ask: null })
  const scope = scopeOf()
  if (!scope || paths.length === 0) return
  setState({ ask: { key, paths, text: questionAbout(paths), recipients: null, to: null, error: null }, notice: null })
  const answer = await request('ask.recipients', scope, { timeoutMs: 30_000 }).then(
    ({ recipients }) => ({ recipients, to: recipients[0]?.terminalId ?? null }),
    (error: unknown) => ({ recipients: [], error: errorText(error) })
  )
  if (stillShows(scope)) setState((s) => (s.ask?.key === key ? { ask: { ...s.ask, ...answer } } : {}))
}

export function editAsk(patch: Partial<Pick<AskDraft, 'text' | 'to'>>): void {
  setState((s) => (s.ask ? { ask: { ...s.ask, ...patch, error: null } } : {}))
}

export const askedAgent = (draft: AskDraft | null = state.ask): AskRecipient | null =>
  draft?.recipients?.find((each) => each.terminalId === draft.to) ?? null

/** Whether an agent waits for an answer, which any message would be taken for. */
export const needsAnswer = (agent: Pick<AskRecipient, 'state'> | null): boolean =>
  agent?.state === 'waiting' || agent?.state === 'blocked'

/** Sends the question. An agent whose state changed since it was shown gets nothing: the new state shows first. */
export async function sendAsk(): Promise<boolean> {
  const scope = scopeOf()
  const draft = state.ask
  const to = askedAgent(draft)
  if (!scope || !draft || !to || needsAnswer(to) || !draft.text.trim() || state.busy) return false
  setState({ busy: t('busy.sendingToAgent') })
  try {
    const { sent, state: now } = await request(
      'ask.send',
      { ...scope, terminalId: to.terminalId, text: draft.text, seen: to.state, paths: draft.paths },
      { timeoutMs: 30_000 }
    )
    if (sent) {
      setState({ ask: null, notice: { tone: 'success', text: t('store.sent') } })
      return true
    }
    const { recipients } = await request('ask.recipients', scope, { timeoutMs: 30_000 }).catch(() => ({
      recipients: (draft.recipients ?? []).map((each) => (each === to ? { ...each, state: now } : each))
    }))
    setState((s) => (s.ask?.key === draft.key ? { ask: { ...s.ask, recipients, error: t('ask.changed') } } : {}))
  } catch (error) {
    setState((s) => (s.ask?.key === draft.key ? { ask: { ...s.ask, error: errorText(error) } } : {}))
  } finally {
    setState({ busy: null })
  }
  return false
}

/** Forgets what the Changes tab showed of a folder, when another one is shown. */
function resetFolder(): void {
  setState({
    // the Undo of a commit belongs to the folder it was made in
    ...(state.notice?.undoCommit ? { notice: null } : {}),
    changes: null,
    changesError: null,
    diffs: {},
    openDiffs: [],
    commits: null,
    commitsError: null,
    openCommits: [],
    commitFiles: {},
    openStashes: [],
    stashFiles: {},
    amend: false,
    branchMenu: null,
    menu: null,
    branches: null,
    branchesError: null,
    openBranches: [],
    branchDetails: {},
    selectedBranches: [],
    mergePlan: null,
    syncPlan: null,
    mergeUndo: null,
    changeFilter: '',
    ask: null,
    pullOffer: null,
    pullForm: null,
    removal: null
  })
  branchesAt = 0
}

/** Opens the Changes view and reads the working tree at once. */
export function showChanges(): void {
  setState({ view: { kind: 'changes' }, notice: null })
  void loadChanges()
}

/** The picker's list is read again past this age while the Changes view shows. */
const TARGETS_MAX_AGE_MS = 15_000
/** The other branches are compared again past this age while their section is open. */
const BRANCHES_MAX_AGE_MS = 20_000

/** What every Changes request names: the workspace and the folder shown, which the worker checks. */
const scopeOf = (): ChangesScope | null =>
  state.workspace ? { workspace: state.workspace, dir: state.changeDir } : null
const stillOn = (scope: ChangesScope) => state.workspace === scope.workspace && state.changeDir === scope.dir

/** As `stillOn`, for what takes long: a terminal opened or renamed meanwhile is still the same workspace. */
const stillShows = (scope: ChangesScope) =>
  sameWorkspace(state.workspace, scope.workspace) && state.changeDir === scope.dir

let targetsLoading: Promise<void> | null = null
/** Lists the folders of the workspace's project; the first answer also picks the one shown. */
export function loadTargets(): Promise<void> {
  const workspace = state.workspace
  if (!workspace) return Promise.resolve()
  if (targetsLoading) return targetsLoading
  targetsLoading = (async () => {
    try {
      const answer = await request('changes.targets', { workspace }, { timeoutMs: 30_000 })
      if (state.workspace !== workspace) return
      setState({ changeTargets: { ...answer, at: Date.now() } })
      if (state.changeDir === null && answer.selected) {
        // what was read meanwhile was the workspace's own folder: the chosen one replaces it
        const shown = state.changes !== null
        setState({ changeDir: answer.selected })
        if (shown) {
          resetFolder()
          void loadChanges()
        }
      }
    } catch {
      // without the list the tab shows the workspace's own folder, as before
      if (state.workspace === workspace && !state.changeTargets)
        setState({ changeTargets: { targets: [], selected: null, at: 0 } })
    } finally {
      targetsLoading = null
    }
  })()
  return targetsLoading
}

/** Shows another folder of the project: everything read of the last one goes. */
export function pickTarget(dir: string): void {
  setState({ pickerOpen: false })
  if (dir === state.changeDir) return
  setState({ changeDir: dir, commitMessage: '', generatedBy: null })
  resetFolder()
  void loadChanges()
}

/** Whether a row of a picker's list matches what was typed: every word, in any of its texts, any case. */
export function matchesQuery(query: string, ...texts: (string | null | undefined)[]): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hay = texts.filter(Boolean).join(' ').toLowerCase()
  return words.every((word) => hay.includes(word))
}

/** Rows past which the Changes tab offers its filter. */
export const FILTER_PAST = 20

export function setChangeFilter(changeFilter: string): void {
  setState({ changeFilter })
}

/** Whether the filter is offered: a long list has it, and a filter in use stays in sight however short the list gets. */
export const offersFilter = (changes: readonly WorkingChange[], filter: string = state.changeFilter): boolean =>
  changes.length > FILTER_PAST || filter !== ''

export const isFiltering = (filter: string = state.changeFilter): boolean => filter.trim() !== ''

/** The changes the filter leaves on screen, by any part of their path. What is not here is never acted on by a group. */
export const shownChanges = (changes: WorkingChange[], filter: string = state.changeFilter): WorkingChange[] =>
  isFiltering(filter) ? changes.filter((change) => matchesQuery(filter, change.path, change.from)) : changes

/** Lists changed files newest first, or by path as Git does, from now on. */
export function setNewestFirst(newestFirst: boolean): void {
  setState({ newestFirst })
  void request('ui.newestFirst', { set: newestFirst }).catch(() => undefined)
  // the write times are read only while they are shown
  if (newestFirst) void loadChanges()
}

/** The order chosen last time. */
export async function restoreNewestFirst(): Promise<void> {
  try {
    const { on } = await request('ui.newestFirst', {}, { timeoutMs: 15_000 })
    if (!on || state.newestFirst) return
    setState({ newestFirst: true })
    if (state.changes) void loadChanges()
  } catch {
    // by path, as Git lists them
  }
}

export const changeKey = (change: Pick<WorkingChange, 'area' | 'path'>): string => `${change.area}:${change.path}`

/**
 * The changes newest first, those without a write time last, in Git's order. With `held`, the order on
 * screen, every row keeps its place and new ones go to the end: rows must not move under the pointer
 * while agents write.
 */
export function byAge(changes: readonly WorkingChange[], held: readonly string[] = []): WorkingChange[] {
  const newest = [...changes].sort((a, b) => (b.writtenAt ?? -1) - (a.writtenAt ?? -1))
  if (held.length === 0) return newest
  const places = new Map(held.map((key, place) => [key, place]))
  const place = (change: WorkingChange) => places.get(changeKey(change)) ?? held.length
  return newest.sort((a, b) => place(a) - place(b))
}

/** The branch name typed in the branch picker, when it names no branch yet and so can be created. */
export function newBranchName(query: string, branches: readonly { name: string }[]): string | null {
  const name = query.trim()
  if (!name || /\s/.test(name)) return null
  return branches.some((branch) => branch.name === name) ? null : name
}

/** The row the arrow keys land on, wrapping at both ends; -1 when the list is empty. */
export function stepPick(at: number, count: number, step: number): number {
  if (count === 0) return -1
  if (at < 0) return step > 0 ? 0 : count - 1
  return (((at + step) % count) + count) % count
}

/** Whether two paths name one folder, however Git and Orca spell it: slashes, a trailing one, a drive's case. */
export function sameDir(a: string, b: string): boolean {
  const norm = (dir: string) => dir.replace(/\\/g, '/').replace(/\/+$/, '')
  const [x, y] = [norm(a), norm(b)]
  return /^[a-z]:\//i.test(x) || /^[a-z]:\//i.test(y) ? x.toLowerCase() === y.toLowerCase() : x === y
}

/** How the picker names a worktree: its project and workspace, as the repository list shows them. */
export function worktreeLabel(dir: string, targets: readonly ChangeTarget[]): string {
  const target = targets.find((each) => sameDir(each.dir, dir))
  if (!target) return dir
  return target.name === target.project ? target.project : `${target.project}/${target.name}`
}

/** Shows the worktree that has `name` checked out, as Git lets a branch be checked out in one only. */
function showWorktreeOf(name: string, dir: string): void {
  const targets = state.changeTargets?.targets ?? []
  const target = targets.find((each) => sameDir(each.dir, dir))
  setState({ branchMenu: null })
  if (!target) {
    setState({ switchNotice: { tone: 'warning', text: t('picker.elsewhereNotListed', name, dir) } })
    return
  }
  pickTarget(target.dir)
  setState({ switchNotice: { tone: 'neutral', text: t('picker.showingWorktree', name, worktreeLabel(dir, targets)) } })
}

/**
 * The branch picker's choice, by click or Enter alike: switches the shown folder to the branch, or
 * shows the worktree that has it checked out; when the uncommitted changes stop the switch, it asks
 * before stashing them. Whatever Git says goes under the header, on every tab.
 */
export async function switchTo(name: string, stash = false): Promise<void> {
  const scope = scopeOf()
  if (!scope || state.busy) return
  const menu = state.branchMenu
  const known = menu && menu !== 'loading' && !('error' in menu) ? menu.branches.find((b) => b.name === name) : null
  if (known?.current) return setState({ branchMenu: null })
  if (known?.checkedOutAt) return showWorktreeOf(name, known.checkedOutAt)
  setState({ busy: t('busy.switching'), switchNotice: null, branchMenu: null, notice: null })
  try {
    const outcome = await request('changes.switchBranch', { ...scope, name, stash }, { timeoutMs: 90_000 })
    if (outcome.status === 'elsewhere') return showWorktreeOf(name, outcome.dir)
    if (outcome.status === 'blocked') {
      setState({
        switchNotice: {
          tone: 'warning',
          text: t('picker.blockedByChanges', name, fileList(outcome.files)),
          stashFor: name
        }
      })
      return
    }
    if (outcome.status === 'switched') setState({ switchNotice: { tone: 'success', text: outcome.message } })
    setState({ branches: null })
    branchesAt = 0
  } catch (error) {
    setState({ switchNotice: { tone: 'danger', text: errorText(error) } })
  } finally {
    setState({ busy: null })
  }
  await loadChanges()
  void loadTargets()
}

/** A few file names, then how many more: a refusal can list hundreds. */
export function fileList(files: readonly string[], shown = 3): string {
  const head = files.slice(0, shown).join(', ')
  return files.length > shown ? `${head} +${files.length - shown}` : head
}

export function dismissSwitchNotice(): void {
  setState({ switchNotice: null })
}

/** Closes both pickers of the header. */
export function closePickers(): void {
  if (state.pickerOpen || state.branchMenu) setState({ pickerOpen: false, branchMenu: null })
}

export function togglePicker(): void {
  const open = !state.pickerOpen
  setState({ pickerOpen: open, branchMenu: null, menu: null })
  if (open) void loadTargets()
}

/** Reads the shown folder's working tree, and with it its commits and, when open, the other branches. */
export async function loadChanges(): Promise<void> {
  if (!state.workspace) return
  if (!state.changeTargets) await loadTargets()
  else if (state.view.kind === 'changes' && Date.now() - state.changeTargets.at > TARGETS_MAX_AGE_MS) void loadTargets()
  const scope = scopeOf()
  if (!scope) return
  try {
    const ages = state.newestFirst ? { ages: true } : {}
    const answer = await request('changes.get', { ...scope, ...ages }, { timeoutMs: 30_000 })
    if (!stillOn(scope)) return
    if (!state.changes && answer.status === 'ready') {
      void loadDraft(scope)
      void loadUndo()
    }
    setState({ changes: answer, changesError: null })
    if (state.view.kind === 'changes' && answer.status === 'ready') {
      void loadCommits()
      if (!state.collapsed.includes('branches') && Date.now() - branchesAt > BRANCHES_MAX_AGE_MS) void loadBranches()
    }
    void loadPullOffer()
  } catch (error) {
    if (stillOn(scope)) setState({ changesError: errorText(error) })
  }
}

/** Opens or closes a section of the Changes tab, as Orca's Source Control folds its groups. */
export function toggleSection(key: string): void {
  const open = state.collapsed.includes(key)
  setState({ collapsed: open ? state.collapsed.filter((each) => each !== key) : [...state.collapsed, key] })
  if (open && key === 'branches') void loadBranches()
}

/** Opens one of the tab's menus, or closes it when it is the open one. */
export function toggleMenu(menu: string | null): void {
  setState({ menu: state.menu === menu ? null : menu, branchMenu: null, pickerOpen: false })
}

/**
 * Opens a change in Orca's main area, as clicking it in Orca's Source Control does: its diff in
 * Orca's own diff tab, a conflict in the file itself.
 */
export async function openChange(change: Pick<WorkingChange, 'area' | 'path'>): Promise<void> {
  const scope = scopeOf()
  if (!scope) return
  try {
    await request('changes.openDiff', { ...scope, area: change.area, path: change.path }, { timeoutMs: 30_000 })
  } catch (error) {
    if (stillOn(scope)) setState({ notice: { tone: 'danger', text: errorText(error) } })
  }
}

/** A diff the panel shows in place: a commit's file, a branch's against the base, another worktree's change, or what Sync would bring. */
export type DiffSource =
  | { kind: 'commit'; oid: string; path: string }
  | { kind: 'branch'; name: string; path: string }
  | { kind: 'worktree'; name: string; area: ChangeArea; path: string }
  | { kind: 'upstream'; tip: string; path: string }

export const diffKey = (source: DiffSource): string => JSON.stringify(source)

async function readDiff(scope: ChangesScope, source: DiffSource, offset: number): Promise<DiffPage> {
  const options = { timeoutMs: 60_000 }
  if (source.kind === 'commit')
    return request('changes.commitDiff', { ...scope, oid: source.oid, path: source.path, offset }, options)
  if (source.kind === 'branch')
    return request('branches.diff', { ...scope, name: source.name, path: source.path, offset }, options)
  if (source.kind === 'upstream')
    return request('sync.diff', { ...scope, tip: source.tip, path: source.path, offset }, options)
  return request(
    'branches.worktreeDiff',
    { ...scope, name: source.name, area: source.area, path: source.path, offset },
    options
  )
}

/** Adds the next page of a diff below what is shown: a large one never comes in one message. */
export function joinPages(shown: ChangeDiff | undefined, page: DiffPage): ChangeDiff {
  if (!shown || shown === 'loading' || 'error' in shown || page.offset === 0 || shown.patch === null) return page
  return { ...page, patch: `${shown.patch}\n${page.patch ?? ''}`, offset: 0 }
}

async function loadDiff(source: DiffSource, offset = 0): Promise<void> {
  const scope = scopeOf()
  if (!scope) return
  const key = diffKey(source)
  if (offset === 0) setState((s) => ({ diffs: { ...s.diffs, [key]: 'loading' } }))
  else
    setState((s) => {
      const shown = s.diffs[key]
      return shown && shown !== 'loading' && !('error' in shown)
        ? { diffs: { ...s.diffs, [key]: { ...shown, more: true } } }
        : {}
    })
  try {
    const page = await readDiff(scope, source, offset)
    if (stillOn(scope)) setState((s) => ({ diffs: { ...s.diffs, [key]: joinPages(s.diffs[key], page) } }))
  } catch (error) {
    if (stillOn(scope)) setState((s) => ({ diffs: { ...s.diffs, [key]: { error: errorText(error) } } }))
  }
}

/** Opens or closes a diff shown in place; a commit's never changes, so it is read once. */
export function toggleDiff(source: DiffSource): void {
  const key = diffKey(source)
  if (state.openDiffs.includes(key)) return setState({ openDiffs: state.openDiffs.filter((each) => each !== key) })
  setState({ openDiffs: [...state.openDiffs, key] })
  const known = state.diffs[key]
  if (source.kind === 'commit' && known && known !== 'loading' && !('error' in known)) return
  void loadDiff(source)
}

/** Opens a diff shown in place, and leaves one already open as it is. */
export function showDiff(source: DiffSource): void {
  if (!state.openDiffs.includes(diffKey(source))) toggleDiff(source)
}

/** The next page of a diff shown in place. */
export function moreDiff(source: DiffSource): void {
  const shown = state.diffs[diffKey(source)]
  if (!shown || shown === 'loading' || 'error' in shown || shown.next === null || shown.more) return
  void loadDiff(source, shown.next)
}

/** The branch's outgoing, incoming and recent commits; a commit that left them closes. */
export async function loadCommits(): Promise<void> {
  const scope = scopeOf()
  if (!scope) return
  try {
    const commits = await request('changes.commits', scope, { timeoutMs: 30_000 })
    if (!stillOn(scope)) return
    const listed = new Set([...commits.outgoing, ...commits.incoming, ...commits.recent].map((c) => c.oid))
    setState((s) => ({ commits, commitsError: null, openCommits: s.openCommits.filter((oid) => listed.has(oid)) }))
  } catch (error) {
    if (stillOn(scope)) setState({ commitsError: errorText(error) })
  }
}

/** Opens or closes a commit's files; a commit never changes, so they are read once. */
export async function toggleCommit(oid: string): Promise<void> {
  if (state.openCommits.includes(oid))
    return setState({ openCommits: state.openCommits.filter((each) => each !== oid) })
  setState({ openCommits: [...state.openCommits, oid] })
  const known = state.commitFiles[oid]
  if (known && known !== 'loading' && !('error' in known)) return
  const scope = scopeOf()
  if (!scope) return
  setState((s) => ({ commitFiles: { ...s.commitFiles, [oid]: 'loading' } }))
  try {
    const files = await request('changes.commitFiles', { ...scope, oid }, { timeoutMs: 30_000 })
    if (stillOn(scope)) setState((s) => ({ commitFiles: { ...s.commitFiles, [oid]: files } }))
  } catch (error) {
    if (stillOn(scope)) setState((s) => ({ commitFiles: { ...s.commitFiles, [oid]: { error: errorText(error) } } }))
  }
}

/** Opens a stash to its files; a stash never changes, so they are read once. */
export async function openStash(oid: string): Promise<void> {
  if (!state.openStashes.includes(oid)) setState({ openStashes: [...state.openStashes, oid] })
  const known = state.stashFiles[oid]
  if (known && (known === 'loading' || !('error' in known))) return
  const scope = scopeOf()
  if (!scope) return
  setState((s) => ({ stashFiles: { ...s.stashFiles, [oid]: 'loading' } }))
  try {
    const contents = await request('changes.stashFiles', { ...scope, oid }, { timeoutMs: 30_000 })
    if (stillShows(scope)) setState((s) => ({ stashFiles: { ...s.stashFiles, [oid]: contents } }))
  } catch (error) {
    if (stillShows(scope)) setState((s) => ({ stashFiles: { ...s.stashFiles, [oid]: { error: errorText(error) } } }))
  }
}

export function toggleStash(oid: string): void {
  if (state.openStashes.includes(oid)) setState({ openStashes: state.openStashes.filter((each) => each !== oid) })
  else void openStash(oid)
}

/** Whether a commit's files are on screen: only then does it show its lines. */
export function commitShowsFiles(oid: string, { openCommits, commitFiles }: State = state): boolean {
  const files = commitFiles[oid]
  return openCommits.includes(oid) && files !== undefined && files !== 'loading' && !('error' in files)
}

/** Whether a branch's files are on screen: only then does it show its lines. */
export function branchShowsFiles(name: string, { openBranches, branchDetails }: State = state): boolean {
  const detail = branchDetails[name]
  return openBranches.includes(name) && detail !== undefined && detail !== 'loading' && !('error' in detail)
}

let branchesAt = 0
/** Compares every other branch and worktree with the shown folder's branch. */
export async function loadBranches(): Promise<void> {
  const scope = scopeOf()
  if (!scope) return
  branchesAt = Date.now()
  try {
    const branches = await request('branches.list', scope, { timeoutMs: 120_000 })
    if (!stillOn(scope)) return
    const names = new Set(branches.branches.map((branch) => branch.name))
    setState((s) => ({
      branches,
      branchesError: null,
      // a branch merged or deleted meanwhile leaves the selection
      selectedBranches: s.selectedBranches.filter((name) => names.has(name)),
      openBranches: s.openBranches.filter((name) => names.has(name))
    }))
    for (const name of state.openBranches) void loadBranch(name)
  } catch (error) {
    if (stillOn(scope)) setState({ branchesError: errorText(error) })
  }
}

async function loadBranch(name: string): Promise<void> {
  const scope = scopeOf()
  if (!scope) return
  if (!state.branchDetails[name]) setState((s) => ({ branchDetails: { ...s.branchDetails, [name]: 'loading' } }))
  try {
    const detail = await request('branches.detail', { ...scope, name }, { timeoutMs: 60_000 })
    if (stillOn(scope)) setState((s) => ({ branchDetails: { ...s.branchDetails, [name]: detail } }))
  } catch (error) {
    if (stillOn(scope))
      setState((s) => ({ branchDetails: { ...s.branchDetails, [name]: { error: errorText(error) } } }))
  }
}

/** Opens or closes a branch: its commits, its files against the base and its worktree's uncommitted changes. */
export function toggleBranch(name: string): void {
  if (state.openBranches.includes(name))
    return setState({ openBranches: state.openBranches.filter((each) => each !== name) })
  setState({ openBranches: [...state.openBranches, name] })
  void loadBranch(name)
}

/** Picks a branch for the merge, or every listed one with something to merge. */
export function selectBranch(name: string | null, on: boolean): void {
  const mergeable = (state.branches?.branches ?? []).filter((branch) => branch.ahead > 0).map((branch) => branch.name)
  if (name === null) return setState({ selectedBranches: on ? mergeable : [] })
  const rest = state.selectedBranches.filter((each) => each !== name)
  setState({ selectedBranches: on ? [...rest, name] : rest })
}

/** The dry run of merging these branches into the base: what each brings and which conflict, before anything is written. */
export async function previewMerge(names: string[]): Promise<void> {
  const scope = scopeOf()
  if (!scope || names.length === 0) return
  setState({ mergePlan: 'loading', notice: null })
  try {
    const plan = await request('merge.plan', { ...scope, names }, { timeoutMs: 180_000 })
    if (stillOn(scope) && state.mergePlan === 'loading') setState({ mergePlan: plan })
  } catch (error) {
    if (stillOn(scope) && state.mergePlan === 'loading') setState({ mergePlan: { error: errorText(error) } })
  }
}

export function cancelMerge(): void {
  setState({ mergePlan: null })
}

/** Merges what the preview showed, once confirmed; refused when the base or a branch moved since. */
export async function confirmMerge(): Promise<boolean> {
  const scope = scopeOf()
  const plan = state.mergePlan
  if (!scope || !plan || plan === 'loading' || 'error' in plan || state.busy) return false
  const tips = plan.steps
    .filter((step) => step.outcome === 'merge')
    .map((step) => ({ branch: step.branch, tip: step.tip }))
  if (tips.length === 0) return false
  setState({ busy: t('busy.mergingBranches'), notice: null })
  try {
    const { message, undo } = await request(
      'merge.run',
      { ...scope, baseHead: plan.baseHead, tips },
      { timeoutMs: 240_000 }
    )
    if (!stillOn(scope)) return true
    setState({ mergePlan: null, mergeUndo: undo, selectedBranches: [], notice: { tone: 'success', text: message } })
    await loadChanges()
    void loadBranches()
    void loadTargets()
    return true
  } catch (error) {
    if (stillOn(scope)) setState({ notice: { tone: 'danger', text: errorText(error) } })
    return false
  } finally {
    setState({ busy: null })
  }
}

/** Reads what Sync moved before the buttons come back: the folder, then its line in the picker and the pull request. */
async function afterSync(): Promise<void> {
  branchesAt = 0
  await loadChanges()
  setState({ busy: null })
  void loadTargets()
  if (state.mergeUndo) void loadUndo()
  void check(true)
}

/**
 * Sync: the worker fetches, then pushes or fast-forwards when one side moved. When both did, it
 * answers what the upstream would bring, and nothing changes until that is confirmed.
 */
export async function startSync(): Promise<void> {
  const scope = scopeOf()
  if (!scope || state.busy) return
  setState({ busy: t('busy.syncing'), notice: null, menu: null, syncPlan: null })
  try {
    const outcome = await request('sync.start', scope, { timeoutMs: 270_000 })
    if (stillShows(scope)) {
      if (outcome.status === 'preview') setState({ syncPlan: outcome.plan })
      else setState({ notice: { tone: 'success', text: outcome.message } })
    }
  } catch (error) {
    if (stillShows(scope)) setState({ notice: { tone: 'danger', text: errorText(error) } })
  }
  await afterSync()
}

export function cancelSync(): void {
  setState({ syncPlan: null })
}

/** Combines what the preview shows into one local merge commit; the preview closes whether or not that worked. */
export async function confirmSync(): Promise<boolean> {
  const scope = scopeOf()
  const plan = state.syncPlan
  if (!scope || !plan || plan.conflict || plan.blocked || state.busy) return false
  const { base, baseHead, upstream, tip } = plan
  setState({ busy: t('busy.mergingBranches'), notice: null })
  let combined = false
  try {
    const { undo } = await request(
      'sync.combine',
      { ...scope, plan: { base, baseHead, upstream, tip } },
      { timeoutMs: 270_000 }
    )
    combined = true
    // the Undo merge bar says what happened, and the main button, now Push, what comes next
    if (stillShows(scope)) setState({ syncPlan: null, mergeUndo: undo })
  } catch (error) {
    if (stillShows(scope)) setState({ syncPlan: null, notice: { tone: 'danger', text: errorText(error) } })
  }
  await afterSync()
  return combined
}

/** Whether the shown folder's last merge can still be taken back. */
export async function loadUndo(): Promise<void> {
  const scope = scopeOf()
  if (!scope) return
  try {
    const { undo } = await request('merge.undo', scope, { timeoutMs: 30_000 })
    if (stillOn(scope)) setState({ mergeUndo: undo })
  } catch {
    // the Undo button is a convenience: without an answer it stays hidden
  }
}

/** Takes the last merge back in one step. */
export async function undoLastMerge(): Promise<void> {
  const scope = scopeOf()
  if (!scope || state.busy) return
  setState({ busy: t('busy.undoingMerge'), notice: null, syncPlan: null })
  try {
    const { message } = await request('merge.undo', { ...scope, run: true }, { timeoutMs: 60_000 })
    if (stillOn(scope)) setState({ mergeUndo: null, notice: message ? { tone: 'success', text: message } : null })
    await loadChanges()
    void loadBranches()
  } catch (error) {
    if (stillOn(scope)) setState({ mergeUndo: null, notice: { tone: 'danger', text: errorText(error) } })
  } finally {
    setState({ busy: null })
  }
}

let draftTimer: ReturnType<typeof setTimeout> | undefined
/** The message as typed; it is kept for the folder a moment after the last key. */
export function setCommitMessage(commitMessage: string): void {
  setState({ commitMessage, generatedBy: null })
  const scope = scopeOf()
  clearTimeout(draftTimer)
  if (!scope) return
  draftTimer = setTimeout(() => {
    void request('changes.draft', { ...scope, set: { message: commitMessage, generatedBy: null } }).catch(
      () => undefined
    )
  }, 500)
}

/** The message left in the commit box of this folder, unless one is being typed. */
async function loadDraft(scope: ChangesScope): Promise<void> {
  try {
    const draft = await request('changes.draft', scope, { timeoutMs: 15_000 })
    if (stillOn(scope) && !state.commitMessage && draft.message)
      setState({ commitMessage: draft.message, generatedBy: draft.generatedBy })
  } catch {
    // a draft is a convenience: without it the box starts empty
  }
}

/** Opens the panel where it was left: Changes, its first tab, unless the pull requests were on screen. */
export async function restoreView(): Promise<void> {
  try {
    const { view } = await request('ui.view', {}, { timeoutMs: 15_000 })
    if (view === 'pulls' && state.view.kind === 'changes') showWorkspace()
  } catch {
    // the default view
  }
}

let savedView: string | null | undefined
/** Remembers which tab is on screen, once per change. */
export function saveView(): void {
  const view = state.view.kind === 'changes' ? 'changes' : 'pulls'
  if (view === savedView) return
  savedView = view
  void request('ui.view', { set: view }).catch(() => undefined)
}

export function setAmend(amend: boolean): void {
  setState({ amend, menu: null })
}

/** Asks an agent for a message from what is staged and puts it in the commit box, where it can be edited. */
export async function generateCommitMessage(): Promise<void> {
  const scope = scopeOf()
  if (!scope || state.busy) return
  setState({ busy: t('busy.generating'), notice: null })
  try {
    const { message, agent } = await request('changes.generateMessage', scope, { timeoutMs: 150_000 })
    if (stillOn(scope)) setState({ commitMessage: message, generatedBy: agent })
  } catch (error) {
    if (stillOn(scope)) setState({ notice: { tone: 'danger', text: errorText(error) } })
  } finally {
    setState({ busy: null })
  }
}

/** Opens or closes the branch menu, reading the local branches as it opens. */
export async function toggleBranchMenu(): Promise<void> {
  if (state.branchMenu) return setState({ branchMenu: null })
  const scope = scopeOf()
  if (!scope) return
  setState({ branchMenu: 'loading', pickerOpen: false, menu: null })
  try {
    const answer = await request('changes.branches', scope, { timeoutMs: 30_000 })
    if (stillOn(scope) && state.branchMenu) setState({ branchMenu: answer })
  } catch (error) {
    if (stillOn(scope) && state.branchMenu) setState({ branchMenu: { error: errorText(error) } })
  }
}

/** Runs one Git write in the shown folder, then reads the working tree again to show the result. */
export async function actOnChanges(label: string, action: ChangeAction): Promise<boolean> {
  const scope = scopeOf()
  if (!scope || state.busy) return false
  // a write moves what the Sync preview was about: it is asked for again
  setState({ busy: label, notice: null, menu: null, syncPlan: null })
  try {
    const remote = ['push', 'pull', 'fetch'].includes(action.kind) || (action.kind === 'commit' && action.push)
    const { message } = await request(
      'changes.action',
      { ...scope, action },
      { timeoutMs: remote || action.kind === 'commit' ? 150_000 : 60_000 }
    )
    if (action.kind === 'commit') {
      clearTimeout(draftTimer)
      setState({ commitMessage: '', generatedBy: null, amend: false })
    }
    if (action.kind === 'createBranch') setState({ branchMenu: null, branches: null })
    // a commit that stayed on this machine can still be taken back in one click
    const undoable = action.kind === 'commit' && !action.push && !action.amend
    if (message) setState({ notice: { tone: 'success', text: message, ...(undoable ? { undoCommit: true } : {}) } })
    // a commit, pull or branch switch moves where the other branches stand
    if (['commit', 'pull', 'createBranch'].includes(action.kind)) branchesAt = 0
    await loadChanges()
    // a new branch or commit changes the picker's line for this folder
    void loadTargets()
    // a merge that was pushed, or has a commit on top, can no longer be taken back in one step
    if (state.mergeUndo) void loadUndo()
    // what reached GitHub changes the branch's pull request: the probe reads it again
    if (remote) void check(true)
    return true
  } catch (error) {
    setState({ notice: { tone: 'danger', text: errorText(error) } })
    await loadChanges()
    return false
  } finally {
    setState({ busy: null })
  }
}

/**
 * Takes the last commit back: its files return as staged changes and its message to the commit box,
 * unless a new one is being written there. The worker refuses once the commit is pushed.
 */
export async function undoLastCommit(): Promise<boolean> {
  const scope = scopeOf()
  if (!scope || state.busy) return false
  setState({ busy: t('busy.undoingCommit'), notice: null, menu: null, syncPlan: null })
  try {
    const { message, draft } = await request('changes.undoCommit', scope, { timeoutMs: 60_000 })
    if (!stillOn(scope)) return true
    if (state.commitMessage.trim() === '') setCommitMessage(draft)
    setState({ notice: { tone: 'success', text: message } })
    branchesAt = 0
    await loadChanges()
    void loadTargets()
    return true
  } catch (error) {
    if (stillOn(scope)) setState({ notice: { tone: 'danger', text: errorText(error) } })
    await loadChanges()
    return false
  } finally {
    setState({ busy: null })
  }
}

/** How many files the working tree has changed, for the Changes tab's count. */
export function changeCount(): number {
  const changes = state.changes
  if (changes?.status !== 'ready') return 0
  // a nested worktree or repository is not a change of this one
  return new Set(changes.changes.filter((change) => !change.nested).map((change) => change.path)).size
}

/** Files at most that Stage all stages without first saying what it will stage. */
export const STAGE_QUIETLY_FILES = 50
/** Added and removed lines at most that Stage all stages without first saying so. */
export const STAGE_QUIETLY_LINES = 5_000

/**
 * What Stage all would stage from these rows: every file not staged yet, never a nested worktree or
 * repository (those are left out and named). `confirm` is whether the set is large or surprising
 * enough to be shown before it is staged.
 */
export type StagePlan = {
  paths: string[]
  files: number
  added: number
  removed: number
  /** New folders Git tracks nothing in, each with how many of the files it holds. */
  folders: { path: string; files: number }[]
  /** Nested worktrees and repositories left out. */
  leftOut: string[]
  confirm: boolean
}

export function stagePlan(rows: readonly WorkingChange[]): StagePlan {
  const candidates = rows.filter((row) => row.area !== 'staged')
  const leftOut = [...new Set(candidates.filter((row) => row.nested).map((row) => row.path))]
  const staged = candidates.filter((row) => !row.nested)
  const paths = [...new Set(staged.map((row) => row.path))]
  const folders = new Map<string, number>()
  for (const row of staged) if (row.folder) folders.set(row.folder, (folders.get(row.folder) ?? 0) + 1)
  let added = 0
  let removed = 0
  for (const row of staged) {
    added += row.added ?? 0
    removed += row.removed ?? 0
  }
  return {
    paths,
    files: paths.length,
    added,
    removed,
    folders: [...folders].map(([path, files]) => ({ path, files })).sort((a, b) => b.files - a.files),
    leftOut,
    confirm: leftOut.length > 0 || paths.length > STAGE_QUIETLY_FILES || added + removed > STAGE_QUIETLY_LINES
  }
}

/** The one action the commit box's main button runs, chosen as Orca's Source Control chooses it. */
export type PrimaryAction =
  | { kind: 'commit'; count: number }
  | { kind: 'amend' }
  | { kind: 'stageAll'; count: number }
  | { kind: 'push'; count: number }
  | { kind: 'publish'; remote: string }
  | { kind: 'pull'; count: number }
  | { kind: 'sync' }
  | { kind: 'none' }

/**
 * Commit what is staged; with nothing staged, stage everything first; with nothing to commit,
 * push, publish, pull or sync, whichever the branch needs.
 */
export function primaryAction(tree: WorkingTree, amend: boolean): PrimaryAction {
  const staged = tree.changes.filter((change) => change.area === 'staged').length
  const conflicts = tree.changes.some((change) => change.area === 'conflict')
  if (amend && !tree.unborn) return { kind: 'amend' }
  if (staged > 0 || conflicts) return { kind: 'commit', count: staged }
  const unstaged = stagePlan(tree.changes).files
  if (unstaged > 0) return { kind: 'stageAll', count: unstaged }
  if (tree.branch && !tree.upstream && tree.pushRemote) return { kind: 'publish', remote: tree.pushRemote }
  if (tree.upstream && tree.ahead > 0 && tree.behind > 0) return { kind: 'sync' }
  if (tree.upstream && tree.ahead > 0) return { kind: 'push', count: tree.ahead }
  if (tree.upstream && tree.behind > 0) return { kind: 'pull', count: tree.behind }
  return { kind: 'none' }
}

/**
 * What a clean worktree says comes next, in plain words: everything is committed, and whether the
 * commits still have to be published, pushed, pulled or both.
 */
export function cleanHint(tree: WorkingTree): string {
  if (tree.unborn || !tree.branch) return t('changes.noneHint')
  if (!tree.upstream)
    return tree.pushRemote ? t('changes.cleanUnpublished', tree.branch, tree.pushRemote) : t('changes.noneHint')
  if (tree.ahead > 0 && tree.behind > 0) return t('changes.cleanDiverged', tree.ahead, tree.behind, tree.upstream)
  if (tree.ahead > 0) return t('changes.cleanAhead', tree.ahead, tree.upstream)
  if (tree.behind > 0) return t('changes.cleanBehind', tree.behind, tree.upstream)
  return t('changes.cleanSynced', tree.upstream)
}

/** What the commit box's main button is about to do, said in plain words for its tooltip. */
export function primaryExplain(action: PrimaryAction, tree: WorkingTree): string {
  const branch = tree.branch ?? tree.head ?? 'HEAD'
  switch (action.kind) {
    case 'commit':
      return t('changes.explainCommit', action.count, branch)
    case 'amend':
      return t('changes.explainAmend')
    case 'stageAll':
      return t('changes.explainStageAll', action.count)
    case 'push':
      return t('changes.explainPush', action.count, tree.upstream ?? '')
    case 'publish':
      return t('changes.explainPublish', branch, action.remote)
    case 'pull':
      return t('changes.explainPull', action.count, tree.upstream ?? '')
    case 'sync':
      return t('changes.explainSync', tree.upstream ?? '')
    case 'none':
      return t('changes.explainNone')
  }
}
