// The plugin's worker: every GitHub call goes through `gh` with the signed-in account, from the
// focused workspace's folder. Orca transpiles this file when it loads: no build step.
import { basename } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type {
  BotContext,
  BranchOwner,
  MergeUndo,
  BotWorker,
  ChangesScope,
  FixRecipient,
  CommitDraft,
  Probe,
  SavedView,
  ProbeTarget,
  WorkingTreeAnswer,
  WorkspaceRef
} from './protocol.ts'
import { setLang, t } from './i18n.ts'
import { runAction } from './server/actions.ts'
import { agentWatch, askAgent, askRecipients, messageAgent, openAgentIn } from './server/agents.ts'
import {
  diffOf,
  isFolderRow,
  listBranches,
  readStatus,
  runChangeAction,
  undoCommit,
  switchBranch,
  workingTree
} from './server/changes.ts'
import { generateCommitMessage } from './server/commit-message.ts'
import { branchCommits, commitFileDiff, commitFiles } from './server/history.ts'
import {
  branchDetail,
  branchFileDiff,
  branchOverview,
  branchWorktreeDiff,
  planMerge,
  runMerge,
  undoable,
  undoMerge
} from './server/branches.ts'
import { withOverlaps } from './server/overlap.ts'
import { combine, startSync, syncFileDiff } from './server/sync.ts'
import { stashFiles } from './server/stash.ts'
import { isDefaultBranch, pullCreator, pushedHead } from './server/create-pull.ts'
import { activityIn, checkRemoval, removeMerged, type Surroundings } from './server/cleanup.ts'
import { targetDescriber } from './server/targets.ts'
import {
  type BotPlace,
  botContext,
  botDirectory,
  chatWorkspace,
  focusedChat,
  handoffChat,
  workerWorkspaces
} from './server/bots.ts'
import { fixPrompt } from './server/fix.ts'
import { fetchImage } from './server/images.ts'
import { inbox, slugOf } from './server/inbox.ts'
import { git } from './server/exec.ts'
import { fetchIssue, runIssueAction } from './server/issue.ts'
import { mentionStore, referenceBook } from './server/mentions.ts'
import { DEFAULT_BRANCHES, prober } from './server/probe.ts'
import { QUESTION_TOOL, questionStore } from './server/questions.ts'
import { fileStore } from './server/pull-request.ts'
import { eachLimited, pullRequestCache } from './server/cache.ts'
import {
  agents,
  agentTerminal,
  type Candidate,
  chatSessions,
  openDiff,
  openFile,
  orcaWorkspaces,
  removeWorktree,
  samePath
} from './server/workspace.ts'

const PREFETCH_EVERY_MS = 5 * 60_000
const PREFETCH_MAX = 12
const PREFETCH_YIELD_MS = 500
const QUESTIONS_KEY = 'questions'

export default function activate(orca: OrcaWorkerApi): void {
  const workspaces = orcaWorkspaces(orca.host)
  const { resolveWorkspaceDir } = workspaces
  const probe = prober()
  const files = fileStore()
  const dashboard = inbox(workspaces)
  const pullRequest = pullRequestCache(probe.fingerprintOf)
  const book = referenceBook()
  const mentions = mentionStore(book, workspaces)
  const bots = botDirectory()

  /**
   * The bot the focused workspace belongs to: its home, where every chat of it runs, else a
   * worktree one of its workers works in. Any other workspace belongs to no bot.
   */
  async function placeOf(workspace: WorkspaceRef): Promise<BotPlace | null> {
    const home = await workspaces.botHome(workspace)
    if (home) return home.id ? { bot: { id: home.id, name: home.name }, role: 'home', rows: [] } : null
    if (workspace.terminalIds.length === 0 && !workspace.branch) return null
    const dir = await resolveWorkspaceDir(workspace)
    if (!dir) return null
    const here = await samePath(dir)
    const homes = await workspaces.botHomes()
    const works = await Promise.all(homes.map((bot) => bots.work(bot.id).catch(() => [])))
    for (const [i, bot] of homes.entries()) {
      const rows = []
      for (const row of works[i]!) if (row.path && (await samePath(row.path)) === here) rows.push(row)
      if (rows.length > 0) return { bot: { id: bot.id, name: bot.name }, role: 'worker', rows }
    }
    return null
  }

  /** In a bot's home, the worktrees its workers work in, and the one the focused chat's worker works in. */
  async function botWorktrees(
    workspace: WorkspaceRef
  ): Promise<{ workers: Map<string, BotWorker>; preferred: string | null }> {
    const home = await workspaces.botHome(workspace)
    if (!home?.id) return { workers: new Map(), preferred: null }
    const [work, chats] = await Promise.all([
      bots.work(home.id).catch(() => []),
      workspace.chat ? bots.chats(home.id).catch(() => []) : []
    ])
    return { workers: workerWorkspaces(work), preferred: chatWorkspace(work, focusedChat(workspace, chats)) }
  }

  async function contextOf(workspace: WorkspaceRef): Promise<BotContext | null> {
    const place = await placeOf(workspace)
    if (!place) return null
    const repos = place.role === 'home' ? await botRepos(workspace) : []
    return botContext(place, workspace, bots, book, repos)
  }

  /** The workspace probe, keeping the full page a branch lookup brings so `pr.get` reuses it. */
  async function probeWorkspace(dir: string, force: boolean, maxAgeMs?: number) {
    const answer = await probe.workspace(dir, force, maxAgeMs)
    if (answer.status === 'found' && answer.page) {
      pullRequest.seed(answer.repo, answer.number, answer.fingerprint, answer.page)
    }
    return answer
  }

  /** What the panel waits on: prefetching beside it slows its GitHub calls down. */
  let foreground = 0
  async function inForeground<T>(work: () => Promise<T>): Promise<T> {
    foreground++
    try {
      return await work()
    } finally {
      foreground--
    }
  }
  const panelIdle = async () => {
    while (foreground > 0) await new Promise((resolve) => setTimeout(resolve, PREFETCH_YIELD_MS))
  }

  let prefetchedAt = 0
  /** The worktrees last worked in, one at a time and only while the panel waits on nothing; a merged PR's page is not kept warm. */
  async function prefetch(): Promise<void> {
    const trees = (await workspaces.recentWorktrees())
      .filter((tree) => tree.branch && !DEFAULT_BRANCHES.has(tree.branch))
      .slice(0, PREFETCH_MAX)
    await eachLimited(trees, 1, async (tree) => {
      await panelIdle()
      const found = await probeWorkspace(tree.path, false)
      if (found.status !== 'found' || !probe.isOpen(found.repo, found.number)) return
      await panelIdle()
      await pullRequest(found.repo, found.number)
    })
  }

  const questions = questionStore({
    shelf: {
      read: () => orca.host.call('storage.get', { key: QUESTIONS_KEY }).then((stored) => stored.value),
      write: (list) => orca.host.call('storage.set', { key: QUESTIONS_KEY, value: list }).then(() => undefined)
    },
    book,
    terminalsIn: async (dir) => (await workspaces.terminalsIn(dir)).map((row) => row.handle),
    changed: () => orca.panels.post('questions.changed', {})
  })
  const logged =
    (label: string) =>
    (error: unknown): void =>
      orca.log(`${label} failed: ${String(error)}`)

  // returning nothing lets the call through at once: the question is recorded after the agent goes on
  orca.hooks.on('agent.tool.before', (event) => {
    if (event.tool !== QUESTION_TOOL || !event.terminalId) return
    void questions.ask(event.terminalId, event.input).catch(logged('question'))
  })
  orca.hooks.on('agent.tool.after', (event) => {
    if (event.tool !== QUESTION_TOOL || !event.terminalId) return
    void questions.answer(event.terminalId).catch(logged('answer'))
  })
  const agentStates = agentWatch(orca.host)
  orca.events.on('agent.status.changed', (event) => {
    agentStates.moved()
    if (!event.terminalId) return
    const state = event.mainAgent?.state ?? event.state
    void questions.moved(event.terminalId, state, event.receivedAt).catch(logged('status'))
  })

  orca.panels.handle('locale.set', ({ locale }) => {
    setLang(locale)
    return null
  })
  orca.panels.handle('pr.probe', ({ target, force, maxAgeMs }) =>
    inForeground(() => probeTarget(target, force, maxAgeMs))
  )
  async function probeTarget(target: ProbeTarget, force: boolean, maxAgeMs: number | null): Promise<Probe> {
    if (target.kind === 'pr') return probe.pullRequest(target.repo, target.number, force, maxAgeMs ?? undefined)
    const dir = await resolveWorkspaceDir(target.workspace)
    if (!dir) {
      const home = await workspaces.botHome(target.workspace)
      const bot = await botRepos(target.workspace)
      // a chat Orca names lists the repository of what it works on, when it links a pull request
      const chatPull = home?.id && target.workspace.chat ? (await contextOf(target.workspace))?.pulls[0] : undefined
      if (chatPull?.thisChat) {
        return {
          status: 'none' as const,
          reason: t('worker.botChatRepo'),
          branch: null,
          repo: chatPull.repo,
          nextCheckMs: 60_000,
          checkedAt: Date.now()
        }
      }
      if (bot.length > 0) {
        return {
          status: 'none' as const,
          reason: bot.length === 1 ? t('worker.botProject') : t('worker.botFirstProject', bot.length),
          branch: null,
          repo: bot[0]!,
          nextCheckMs: 60_000,
          checkedAt: Date.now()
        }
      }
      if (home) {
        return {
          status: 'none' as const,
          reason: t('worker.botNoProject', home.name),
          branch: null,
          repo: null,
          nextCheckMs: 60_000,
          checkedAt: Date.now()
        }
      }
      return {
        status: 'none' as const,
        reason: target.workspace.branch ? t('worker.noFolder') : t('worker.noBranch'),
        branch: target.workspace.branch,
        repo: null,
        nextCheckMs: 15_000,
        checkedAt: Date.now()
      }
    }
    const answer = await probeWorkspace(dir, force, maxAgeMs ?? undefined)
    if (answer.status !== 'found') return answer
    return { ...answer, mainCheckout: await workspaces.isMainCheckout(dir) }
  }
  /** The GitHub repositories of the projects a bot links, so its home lists their pull requests. */
  async function botRepos(workspace: WorkspaceRef): Promise<string[]> {
    const slugs = await Promise.all(
      (await workspaces.botProjects(workspace)).map(async (project) => {
        const remote = await git(project.path, 'remote', 'get-url', 'origin')
        return remote ? slugOf(remote) : null
      })
    )
    return [...new Set(slugs.flatMap((slug) => (slug ? [slug] : [])))]
  }
  orca.panels.handle('pr.get', ({ repo, number }) => inForeground(() => pullRequest(repo, number)))
  orca.panels.handle('pr.cached', async ({ workspace }) => {
    const dir = await resolveWorkspaceDir(workspace)
    const known = dir ? await probe.known(dir) : null
    return known ? pullRequest.peek(known.repo, known.number) : null
  })
  orca.panels.handle('pr.prefetch', () => {
    if (Date.now() - prefetchedAt < PREFETCH_EVERY_MS) return { started: false }
    prefetchedAt = Date.now()
    void prefetch().catch((error: unknown) => orca.log(`prefetch failed: ${String(error)}`))
    return { started: true }
  })
  orca.panels.handle('pr.files', ({ repo, number }) => files.list(repo, number))
  orca.panels.handle('pr.patch', ({ repo, number, filename }) => files.patch(repo, number, filename))
  orca.panels.handle('pr.action', async ({ repo, number, action }) => ({
    message: await runAction(repo, number, action)
  }))
  orca.panels.handle('pr.fixPrompt', async ({ repo, number, target }) => ({
    text: await fixPrompt(repo, number, target)
  }))
  orca.panels.handle('pr.image', ({ url }) => fetchImage(url))
  orca.panels.handle('file.open', async ({ workspace, path, line }) => {
    const dir = await resolveWorkspaceDir(workspace)
    if (!dir) throw new Error(t('worker.noFolder'))
    return openFile(dir, await workspaces.selectorOf(workspace, dir), path, line)
  })
  orca.panels.handle('mentions.scan', async ({ workspace }) => {
    const dir = await resolveWorkspaceDir(workspace)
    const all = chatSessions(await agents().catch(() => []), workspace)
    // a bot's chats share its home: with the focused chat named, only that one's conversation counts
    const focused = workspace.chat && all.includes(workspace.chat) ? workspace.chat : null
    const chats = focused ? [focused] : all
    if (!dir && chats.length === 0) return { mentions: [] }
    // by workspace before folder: folder workspaces sharing one folder each have their own chats
    const key = `${workspace.id ?? dir ?? workspace.displayName}${focused ? `|${focused}` : ''}`
    return { mentions: await mentions.scan({ key, dir, chats }) }
  })
  orca.panels.handle('questions.get', async ({ workspace }) => {
    const dir = await resolveWorkspaceDir(workspace)
    return { questions: dir ? await questions.waiting(dir) : [] }
  })
  orca.panels.handle('pr.agent', async ({ repo, number, headRefName }) => {
    const dir = await dashboard.worktreeOf(repo, headRefName)
    if (!dir) return { terminalId: null, asking: false }
    const names = (item: { repo: string; number: number }) =>
      item.number === number && item.repo.toLowerCase() === repo.toLowerCase()
    const asking = (await questions.waiting(dir)).filter((each) => each.items.some(names))
    return agentTerminal(
      await workspaces.terminalsIn(dir, true),
      asking.map((each) => each.terminalId)
    )
  })
  orca.panels.handle('agent.open', ({ terminalId }) => workspaces.showTerminal(terminalId))
  orca.panels.handle('agent.openIn', async (scope) => openAgentIn(orca.host, (await inChangesDir(scope)).dir))
  orca.panels.handle('ask.recipients', async (scope) => ({
    recipients: await askRecipients(orca.host, (await inChangesDir(scope)).dir)
  }))
  orca.panels.handle('ask.send', async ({ terminalId, text, seen, paths, ...scope }) =>
    askAgent(orca.host, (await inChangesDir(scope)).dir, { terminalId, text: text.slice(0, 60_000), seen, paths })
  )
  orca.panels.handle('bot.context', ({ workspace }) => contextOf(workspace))

  /**
   * Who can take a pull request's fix: the agents in the worktree on its branch (in a bot's context,
   * the worktree of the bot's worker that opened it, on any project), then the bot itself, in the
   * chat owning the item that links the pull request, else the focused chat, else its Home chat.
   */
  async function fixRecipients(
    workspace: WorkspaceRef,
    repo: string,
    number: number,
    headRefName: string
  ): Promise<{ recipients: FixRecipient[]; botName: string | null }> {
    const place = await placeOf(workspace)
    const ref = { repo, number }
    const same = (pr: { repo: string; number: number } | null) =>
      pr !== null && pr.number === number && pr.repo.toLowerCase() === repo.toLowerCase()
    const work = place ? await bots.work(place.bot.id).catch(() => []) : []
    const workerRow = work.filter((row) => same(row.pr) && row.path).sort((a, b) => b.startedAt - a.startedAt)[0]
    const trees = await workspaces.worktrees()
    const workerKey = workerRow?.path ? await samePath(workerRow.path) : null
    let workerTree: (typeof trees)[number] | undefined
    for (const tree of trees) if (workerKey && (await samePath(tree.path)) === workerKey) workerTree = tree
    const dir = workerTree?.path ?? (await dashboard.worktreeOf(repo, headRefName))
    const name = workerTree?.displayName ?? trees.find((tree) => tree.path === dir)?.displayName ?? ''
    const recipients: FixRecipient[] = []
    if (dir) {
      for (const row of await workspaces.terminalsIn(dir, true)) {
        if (!row.agentIdentity || !row.running) continue
        recipients.push({
          kind: 'terminal',
          key: `terminal:${row.handle}`,
          terminalId: row.handle,
          ...row.running,
          label: workerRow ? t('fix.toWorker', place!.bot.name, name) : `${name}: ${row.agentIdentity}`
        })
      }
    }
    if (place) {
      const [chats, items] = await Promise.all([
        bots.chats(place.bot.id).catch(() => []),
        bots.items(place.bot.id).catch(() => [])
      ])
      const focused = place.role === 'home' ? focusedChat(workspace, chats) : null
      const chatId = handoffChat(items, ref, focused)
      const chat = chats.find((each) => each.id === chatId)
      recipients.push({
        kind: 'bot',
        key: `bot:${place.bot.id}:${chatId ?? 'home'}`,
        botId: place.bot.id,
        chatId,
        label: chat && !chat.home ? t('fix.toBotChat', place.bot.name, chat.title) : t('fix.toBotHome', place.bot.name)
      })
    }
    return { recipients, botName: place?.bot.name ?? null }
  }
  orca.panels.handle('fix.recipients', async ({ workspace, repo, number, headRefName }) => ({
    recipients: (await fixRecipients(workspace, repo, number, headRefName)).recipients
  }))
  orca.panels.handle('bot.handoff', async ({ workspace, repo, number, headRefName, key, text }) => {
    // the bot and chat are found again here: the panel's word names one, it does not choose it
    const { recipients, botName } = await fixRecipients(workspace, repo, number, headRefName)
    const to = recipients.find((each) => each.kind === 'bot' && each.key === key)
    if (!to || to.kind !== 'bot') throw new Error(t('fix.botGone'))
    await bots.handoff(to.botId, to.chatId, `Fix ${repo}#${number}`, text.slice(0, 60_000))
    return { message: t('fix.handedOff', botName ?? '') }
  })
  orca.panels.handle('workspace.remove', async ({ workspace }) => {
    const dir = await resolveWorkspaceDir(workspace)
    if (!dir) throw new Error(t('worker.noFolder'))
    if (await workspaces.isMainCheckout(dir)) throw new Error(t('worker.mainCheckout'))
    await removeWorktree(dir)
    return null
  })
  orca.panels.handle('agent.send', (message) => messageAgent(orca.host, message))
  orca.panels.handle('inbox.get', ({ force }) => dashboard.read(force))
  orca.panels.handle('repo.list', ({ repo, state, kind }) => dashboard.list(repo, state, kind))
  orca.panels.handle('issue.get', ({ repo, number }) => fetchIssue(repo, number))
  orca.panels.handle('issue.action', async ({ repo, number, action }) => ({
    message: await runIssueAction(repo, number, action)
  }))
  orca.panels.handle('inbox.open', ({ repo, number }) => dashboard.open(repo, number))

  /**
   * The folder whose changes the panel shows and writes to: the one picked in the header, which
   * must be one of the workspace's own candidates, else the workspace's folder or, for a bot's
   * home, its first project's checkout. Nothing else is ever acted on.
   */
  async function inChangesDir({ workspace, dir }: ChangesScope): Promise<Candidate> {
    const found = await workspaces.changesDir(workspace, dir, (await botWorktrees(workspace)).workers)
    if (!found) throw new Error(t('worker.noFolder'))
    return found
  }
  const describeTargets = targetDescriber()
  orca.panels.handle('changes.targets', async ({ workspace }) => {
    const { workers, preferred } = await botWorktrees(workspace)
    const { candidates, fallback } = await workspaces.changeCandidates(workspace, workers)
    // the picker names each folder as the workspace list spells it
    const preferredKey = preferred ? await samePath(preferred) : null
    const preferredDir = candidates.find((each) => each.key === preferredKey)?.dir ?? null
    return describeTargets(candidates, fallback, preferredDir)
  })
  orca.panels.handle('changes.get', async ({ ages, ...scope }): Promise<WorkingTreeAnswer> => {
    let place: Awaited<ReturnType<typeof workspaces.changesPlace>>
    try {
      place = await workspaces.changesPlace(scope.workspace, scope.dir, (await botWorktrees(scope.workspace)).workers)
    } catch (error) {
      return { status: 'none', reason: error instanceof Error ? error.message : String(error) }
    }
    if (!place) {
      const reason = scope.workspace.branch ? t('worker.noFolder') : t('worker.noRepository')
      return { status: 'none', reason }
    }
    try {
      const { found, others } = place
      const { editsIn } = describeTargets
      const [tree, states] = await Promise.all([
        workingTree(found.dir, found.project, ages === true),
        agentStates.states()
      ])
      const agents = [found, ...others].flatMap(({ dir, key }) => {
        const state = states.get(key)
        return state ? [{ dir, state }] : []
      })
      return withOverlaps(
        { ...tree, ...(agents.length > 0 ? { agents } : {}) },
        editsIn(found.dir),
        others.map(({ dir, name }) => ({ dir, name, edits: editsIn(dir) }))
      )
    } catch (error) {
      return { status: 'none', reason: error instanceof Error ? error.message : String(error) }
    }
  })
  /** What a removal must keep clear of, read afresh each time: the folders in view and every workspace of Orca's. */
  async function surroundings(scope: ChangesScope, dir: string): Promise<Surroundings> {
    const [focused, { workspaces: rows }] = await Promise.all([
      resolveWorkspaceDir(scope.workspace),
      orca.host.call('workspace.list', {})
    ])
    return {
      shown: [dir, ...(focused ? [focused] : [])],
      workspaces: rows.filter((row) => row.hostId === null || row.hostId === 'local').map((row) => row.path),
      activity: (target) => activityIn(orca.host, target)
    }
  }
  orca.panels.handle('worktree.check', async ({ branch, target, ...scope }) => {
    const { dir } = await inChangesDir(scope)
    return checkRemoval(dir, { branch, dir: target }, await surroundings(scope, dir))
  })
  orca.panels.handle('worktree.remove', async ({ branch, target, ...scope }) => {
    const { dir } = await inChangesDir(scope)
    const around = await surroundings(scope, dir)
    const message = await removeMerged(dir, { branch, dir: target }, around, async (each) => {
      // Orca finds a workspace by the path it spells itself, which is not always how Git spells it
      const key = await samePath(each)
      for (const path of around.workspaces) if ((await samePath(path)) === key) return removeWorktree(path, 'keep')
      throw new Error(t('clean.unknown'))
    })
    return { message }
  })
  const pulls = pullCreator()
  orca.panels.handle('pull.offer', async (scope) => {
    const { dir } = await inChangesDir(scope)
    const head = await pushedHead(dir)
    return { offer: head !== null && !(await isDefaultBranch(dir, head)) && (await probe.lacksPull(dir)) }
  })
  orca.panels.handle('pull.plan', async ({ target, base, ...scope }) =>
    pulls.plan((await inChangesDir(scope)).dir, { target, base })
  )
  orca.panels.handle('pull.create', async ({ target, base, headOid, title, body, draft, ...scope }) => {
    const { dir } = await inChangesDir(scope)
    const made = await pulls.create(dir, { target, base, headOid, title, body, draft })
    await probe.opened(dir, made.repo, made.number)
    return made
  })
  orca.panels.handle('changes.diff', async ({ area, path, offset, ...scope }) =>
    diffOf((await inChangesDir(scope)).dir, area, path, offset ?? 0)
  )
  orca.panels.handle('changes.openDiff', async ({ area, path, ...scope }) => {
    const { dir } = await inChangesDir(scope)
    // only a change git status lists: the panel's word names it, it does not choose a file
    const row = (await readStatus(dir)).changes.find((change) => change.path === path && change.area === area)
    if (!row) throw new Error(t('git.noSuchChange', path))
    // a nested worktree or repository is a whole checkout of its own: it has no diff here
    if (area === 'untracked' && isFolderRow(path)) throw new Error(t('git.nestedNoDiff', path))
    const selector = await workspaces.selectorOf(scope.workspace, dir)
    // a conflict is resolved in the file itself, its markers in view
    if (area === 'conflict') return openFile(dir, selector, path, null)
    return openDiff(dir, selector, path, area === 'staged')
  })
  orca.panels.handle('changes.action', async ({ action, ...scope }) => {
    const candidate = await inChangesDir(scope)
    const message = await runChangeAction(candidate.dir, action)
    if (action.kind === 'commit') await writeDraft(candidate, { message: '', generatedBy: null })
    return { message }
  })
  orca.panels.handle('changes.undoCommit', async (scope) => undoCommit((await inChangesDir(scope)).dir))
  orca.panels.handle('changes.stashFiles', async ({ oid, ...scope }) =>
    stashFiles((await inChangesDir(scope)).dir, oid)
  )
  orca.panels.handle('changes.switchBranch', async ({ name, stash, ...scope }) =>
    switchBranch((await inChangesDir(scope)).dir, name, stash === true)
  )
  orca.panels.handle('changes.commits', async (scope) => {
    const { dir } = await inChangesDir(scope)
    return branchCommits(dir, await readStatus(dir))
  })
  orca.panels.handle('changes.commitFiles', async ({ oid, ...scope }) =>
    commitFiles((await inChangesDir(scope)).dir, oid)
  )
  orca.panels.handle('changes.commitDiff', async ({ oid, path, offset, ...scope }) =>
    commitFileDiff((await inChangesDir(scope)).dir, oid, path, offset ?? 0)
  )

  /** Every bot worker's worktree on this machine, by folder, with the bot and the work it does there. */
  let owners: { at: number; map: Promise<Map<string, BranchOwner>> } | null = null
  const botOwners = (): Promise<Map<string, BranchOwner>> => {
    if (owners && Date.now() - owners.at < 20_000) return owners.map
    const map = (async () => {
      const found = new Map<string, BranchOwner>()
      for (const bot of await workspaces.botHomes().catch(() => [])) {
        const work = (await bots.work(bot.id).catch(() => [])).sort((a, b) => a.startedAt - b.startedAt)
        for (const row of work) {
          if (!row.path || row.server) continue
          found.set(await samePath(row.path), { bot: bot.name, worker: row.name, state: row.state, chat: row.chat })
        }
      }
      return found
    })()
    owners = { at: Date.now(), map }
    return map
  }
  const lookups = {
    ownerOf: async (dir: string) => (await botOwners()).get(await samePath(dir)) ?? null,
    nameOf: async (dir: string) => {
      const key = await samePath(dir)
      for (const tree of await workspaces.worktrees().catch(() => [])) {
        if ((await samePath(tree.path)) === key) return tree.displayName
      }
      return basename(dir) || dir
    }
  }
  orca.panels.handle('branches.list', async (scope) => branchOverview((await inChangesDir(scope)).dir, lookups))
  orca.panels.handle('branches.detail', async ({ name, ...scope }) =>
    branchDetail((await inChangesDir(scope)).dir, name)
  )
  orca.panels.handle('branches.diff', async ({ name, path, offset, ...scope }) =>
    branchFileDiff((await inChangesDir(scope)).dir, name, path, offset ?? 0)
  )
  orca.panels.handle('branches.worktreeDiff', async ({ name, area, path, offset, ...scope }) =>
    branchWorktreeDiff((await inChangesDir(scope)).dir, name, area, path, offset ?? 0)
  )
  orca.panels.handle('merge.plan', async ({ names, ...scope }) => planMerge((await inChangesDir(scope)).dir, names))
  /** The last merge made in each folder, so Undo still works after the panel reloads. */
  const undoKey = (candidate: Candidate) => `merge:${candidate.key}`
  const readUndo = async (candidate: Candidate): Promise<MergeUndo | null> => {
    const { value } = await orca.host.call('storage.get', { key: undoKey(candidate) })
    const undo = value as Partial<MergeUndo> | null
    return undo && typeof undo.before === 'string' && typeof undo.after === 'string' && typeof undo.base === 'string'
      ? {
          base: undo.base,
          before: undo.before,
          after: undo.after,
          merged: Array.isArray(undo.merged) ? undo.merged.map(String) : [],
          at: Number(undo.at) || 0
        }
      : null
  }
  orca.panels.handle('merge.run', async ({ baseHead, tips, ...scope }) => {
    const candidate = await inChangesDir(scope)
    const done = await runMerge(candidate.dir, baseHead, tips)
    if (done.undo) await orca.host.call('storage.set', { key: undoKey(candidate), value: done.undo })
    return done
  })
  orca.panels.handle('sync.start', async (scope) => startSync((await inChangesDir(scope)).dir))
  orca.panels.handle('sync.combine', async ({ plan, ...scope }) => {
    const candidate = await inChangesDir(scope)
    const done = await combine(candidate.dir, plan)
    await orca.host.call('storage.set', { key: undoKey(candidate), value: done.undo })
    return done
  })
  orca.panels.handle('sync.diff', async ({ tip, path, offset, ...scope }) =>
    syncFileDiff((await inChangesDir(scope)).dir, tip, path, offset ?? 0)
  )
  orca.panels.handle('merge.undo', async ({ run, ...scope }) => {
    const candidate = await inChangesDir(scope)
    const undo = await readUndo(candidate)
    if (!run) {
      if (await undoable(candidate.dir, undo)) return { message: null, undo }
      if (undo) await orca.host.call('storage.delete', { key: undoKey(candidate) })
      return { message: null, undo: null }
    }
    if (!undo) throw new Error(t('merge.undoMoved', ''))
    // refused, with the reason, once the merge is pushed or something came after it
    const message = await undoMerge(candidate.dir, undo)
    await orca.host.call('storage.delete', { key: undoKey(candidate) })
    return { message, undo: null }
  })
  orca.panels.handle('changes.branches', async (scope) => ({
    branches: await listBranches((await inChangesDir(scope)).dir)
  }))
  /** Commit drafts by folder, in the plugin's own storage: a reload or another folder's visit keeps them. */
  const draftKey = (candidate: Candidate) => `draft:${candidate.key}`
  const readDraft = async (candidate: Candidate): Promise<CommitDraft> => {
    const { value } = await orca.host.call('storage.get', { key: draftKey(candidate) })
    const draft = value as Partial<CommitDraft> | null
    return {
      message: typeof draft?.message === 'string' ? draft.message : '',
      generatedBy: typeof draft?.generatedBy === 'string' ? draft.generatedBy : null
    }
  }
  const writeDraft = async (candidate: Candidate, draft: CommitDraft): Promise<void> => {
    if (draft.message.trim()) await orca.host.call('storage.set', { key: draftKey(candidate), value: draft })
    else await orca.host.call('storage.delete', { key: draftKey(candidate) })
  }
  orca.panels.handle('changes.draft', async ({ set, ...scope }) => {
    const candidate = await inChangesDir(scope)
    if (set) await writeDraft(candidate, { message: set.message.slice(0, 20_000), generatedBy: set.generatedBy })
    return readDraft(candidate)
  })
  orca.panels.handle('changes.generateMessage', async (scope) => {
    const candidate = await inChangesDir(scope)
    const written = await generateCommitMessage(candidate.dir, (await readStatus(candidate.dir)).branch)
    await writeDraft(candidate, { message: written.message, generatedBy: written.agent })
    return written
  })
  orca.panels.handle('ui.view', async ({ set }): Promise<{ view: SavedView }> => {
    if (set !== undefined) await orca.host.call('storage.set', { key: 'view', value: set })
    const { value } = await orca.host.call('storage.get', { key: 'view' })
    return { view: value === 'changes' || value === 'pulls' ? value : null }
  })
  orca.panels.handle('ui.newestFirst', async ({ set }) => {
    if (set !== undefined) await orca.host.call('storage.set', { key: 'newestFirst', value: set })
    return { on: (await orca.host.call('storage.get', { key: 'newestFirst' })).value === true }
  })
  orca.panels.handle('changes.open', async ({ path, ...scope }) => {
    const { dir } = await inChangesDir(scope)
    return openFile(dir, await workspaces.selectorOf(scope.workspace, dir), path, null)
  })
}
