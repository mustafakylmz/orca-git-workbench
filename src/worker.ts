// The plugin's worker: every GitHub call goes through `gh` with the signed-in account, from the
// focused workspace's folder. Orca transpiles this file when it loads: no build step.
import type { OrcaWorkerApi } from 'orca/worker'
import type {
  ChangesScope,
  CommitDraft,
  Probe,
  SavedView,
  ProbeTarget,
  WorkingTreeAnswer,
  WorkspaceRef
} from './protocol.ts'
import { setLang, t } from './i18n.ts'
import { runAction } from './server/actions.ts'
import { diffOf, listBranches, readStatus, runChangeAction, workingTree } from './server/changes.ts'
import { generateCommitMessage } from './server/commit-message.ts'
import { branchCommits, commitFileDiff, commitFiles } from './server/history.ts'
import { targetDescriber } from './server/targets.ts'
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
  openFile,
  orcaWorkspaces,
  removeWorktree
} from './server/workspace.ts'

/** `terminal.sendText` takes at most this many characters per call. */
const SEND_CHUNK = 4_000
const PASTE_START = '\u001b[200~'
const PASTE_END = '\u001b[201~'

const PREFETCH_EVERY_MS = 5 * 60_000
const PREFETCH_MAX = 12
const PREFETCH_YIELD_MS = 500
const QUESTIONS_KEY = 'questions'

/**
 * Agent TUIs read typed newlines as Enter, so a multi-line message goes in as one bracketed paste,
 * split across calls when it is long, and is submitted once at the end.
 */
async function sendToAgent(orca: OrcaWorkerApi, terminalId: string, text: string): Promise<{ accepted: boolean }> {
  // a log or comment carrying ESC[201~ would end the paste early and submit the rest line by line
  const safe = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
  const pasted = `${PASTE_START}${safe}${PASTE_END}`
  for (let at = 0; at < pasted.length; at += SEND_CHUNK) {
    const last = at + SEND_CHUNK >= pasted.length
    const text = pasted.slice(at, at + SEND_CHUNK)
    const { accepted } = await orca.host.call('terminal.sendText', { terminalId, text, enter: last })
    if (!accepted) return { accepted: false }
  }
  return { accepted: true }
}

export default function activate(orca: OrcaWorkerApi): void {
  const workspaces = orcaWorkspaces(orca.host)
  const { resolveWorkspaceDir } = workspaces
  const probe = prober()
  const files = fileStore()
  const dashboard = inbox(workspaces)
  const pullRequest = pullRequestCache(probe.fingerprintOf)
  const book = referenceBook()
  const mentions = mentionStore(book, workspaces)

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
  orca.events.on('agent.status.changed', (event) => {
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
      const bot = await botRepos(target.workspace)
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
    return openFile(dir, path, line)
  })
  orca.panels.handle('mentions.scan', async ({ workspace }) => {
    const dir = await resolveWorkspaceDir(workspace)
    const chats = chatSessions(await agents().catch(() => []), workspace)
    if (!dir && chats.length === 0) return { mentions: [] }
    return { mentions: await mentions.scan({ key: dir ?? workspace.id ?? workspace.displayName, dir, chats }) }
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
  orca.panels.handle('workspace.remove', async ({ workspace }) => {
    const dir = await resolveWorkspaceDir(workspace)
    if (!dir) throw new Error(t('worker.noFolder'))
    if (await workspaces.isMainCheckout(dir)) throw new Error(t('worker.mainCheckout'))
    await removeWorktree(dir)
    return null
  })
  orca.panels.handle('agent.send', ({ terminalId, text }) => sendToAgent(orca, terminalId, text))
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
    const found = await workspaces.changesDir(workspace, dir)
    if (!found) throw new Error(t('worker.noFolder'))
    return found
  }
  const describeTargets = targetDescriber()
  orca.panels.handle('changes.targets', async ({ workspace }) => {
    const { candidates, fallback } = await workspaces.changeCandidates(workspace)
    return describeTargets(candidates, fallback)
  })
  orca.panels.handle('changes.get', async (scope): Promise<WorkingTreeAnswer> => {
    let found: Candidate | null
    try {
      found = await workspaces.changesDir(scope.workspace, scope.dir)
    } catch (error) {
      return { status: 'none', reason: error instanceof Error ? error.message : String(error) }
    }
    if (!found) {
      const reason = scope.workspace.branch ? t('worker.noFolder') : t('worker.noRepository')
      return { status: 'none', reason }
    }
    try {
      return await workingTree(found.dir, found.project)
    } catch (error) {
      return { status: 'none', reason: error instanceof Error ? error.message : String(error) }
    }
  })
  orca.panels.handle('changes.diff', async ({ area, path, ...scope }) =>
    diffOf((await inChangesDir(scope)).dir, area, path)
  )
  orca.panels.handle('changes.action', async ({ action, ...scope }) => {
    const candidate = await inChangesDir(scope)
    const message = await runChangeAction(candidate.dir, action)
    if (action.kind === 'commit') await writeDraft(candidate, { message: '', generatedBy: null })
    return { message }
  })
  orca.panels.handle('changes.commits', async (scope) => {
    const { dir } = await inChangesDir(scope)
    return branchCommits(dir, await readStatus(dir))
  })
  orca.panels.handle('changes.commitFiles', async ({ oid, ...scope }) =>
    commitFiles((await inChangesDir(scope)).dir, oid)
  )
  orca.panels.handle('changes.commitDiff', async ({ oid, path, ...scope }) =>
    commitFileDiff((await inChangesDir(scope)).dir, oid, path)
  )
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
    return { view: value === 'changes' ? 'changes' : null }
  })
  orca.panels.handle('changes.open', async ({ path, ...scope }) =>
    openFile((await inChangesDir(scope)).dir, path, null)
  )
}
