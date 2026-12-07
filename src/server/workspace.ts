import { t } from '../i18n.ts'
import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, posix, relative, resolve, sep, win32 } from 'node:path'
import type { HostMethods } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import type { AgentRunState, BotWorker, WorkspaceRef } from '../protocol.ts'
import { botOfJson } from './bots.ts'
import { run } from './exec.ts'

/** A terminal of a workspace, and the agent running in it when there is one. */
export type TerminalRow = {
  handle: string
  agentIdentity?: string | null
  /** What that agent was doing, and the workspace that says so. */
  running?: { workspaceId: string; state: AgentRunState }
}
/** An agent as `orca agent list` gives it: a chat has a session to read and no terminal. */
export type AgentRow = { orcaSessionId?: string | null; kind?: string; worktreeId?: string }
type Workspace = HostMethods['workspace.list']['result']['workspaces'][number]
export type WorktreeRow = { id: string; path: string; branch: string; displayName: string; repoId: string | null }
export type Project = HostMethods['project.list']['result']['projects'][number]
/** A folder the Changes tab may show, with one spelling of its path (`key`) to compare by. */
export type Candidate = {
  dir: string
  key: string
  name: string
  project: string
  focused: boolean
  main: boolean
  worker?: BotWorker | null
}
/** A bot whose home is a folder workspace on this machine. */
export type BotHome = { id: string; name: string; projects: string[]; workspaceId: string }

async function orcaJson<T>(args: string[], timeoutMs = 15_000): Promise<T> {
  const out = JSON.parse(await run('orca', [...args, '--json'], { timeoutMs })) as {
    ok: boolean
    result?: T
    error?: { message: string }
  }
  if (!out.ok || !out.result) throw new Error(out.error?.message ?? t('exec.orcaFailed', args.join(' ')))
  return out.result
}

/** Orca's lists change when terminals or worktrees open and close, not between two probes. */
function cached<T>(ttlMs: number, load: () => Promise<T>): (fresh?: boolean) => Promise<T> {
  let last: { at: number; value: Promise<T> } | null = null
  return (fresh = false) => {
    if (fresh || !last || Date.now() - last.at > ttlMs) {
      const value = load()
      last = { at: Date.now(), value }
      value.catch(() => {
        last = null
      })
    }
    return last.value
  }
}

/**
 * `orca agent list` stays: Orca's `agents.list` names a chat by the agent's own session, not the
 * Orca session `orca agent read` takes, and no host method reads a chat.
 */
export const agents = cached(10_000, () => orcaJson<{ agents: AgentRow[] }>(['agent', 'list']).then((r) => r.agents))

/**
 * The chats open in a workspace, by the session `orca agent read` takes. A chat is no terminal and
 * a bot's workspace is a folder no worktree lists, so only the workspace's own id finds them.
 */
export function chatSessions(rows: AgentRow[], workspace: WorkspaceRef): string[] {
  if (!workspace.id) return []
  return rows.flatMap((row) =>
    row.kind === 'chat' && row.worktreeId === workspace.id && row.orcaSessionId ? [row.orcaSessionId] : []
  )
}

/** Git and the files run on this machine: a workspace on an SSH host or a paired server is not here. */
const onThisMachine = (row: { hostId: string | null }) => row.hostId === null || row.hostId === 'local'

const shortBranch = (ref: string) => ref.replace(/^refs\/heads\//, '')

/** One spelling per folder: a trailing slash, a symlink such as /tmp or a case difference on macOS do not make two. */
export async function samePath(path: string): Promise<string> {
  return realpath(path).catch(() => resolve(path))
}

/**
 * Whether a folder is a Git checkout of its own, whatever Orca registered it as. One that only sits
 * inside another checkout is not: it would lend it that repository. Git refusing to read one that is
 * there still counts, so the panel gives Git's reason instead of saying there is no repository.
 */
async function isCheckout(dir: string): Promise<boolean> {
  const marked = await stat(join(dir, '.git')).then(
    () => true,
    () => false
  )
  if (!marked) return false
  try {
    const top = await run('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { timeoutMs: 10_000 })
    return (await samePath(top.trim())) === (await samePath(dir))
  } catch (error) {
    return !/not a git repository/i.test(String(error))
  }
}

/** An agent's TUI draws on the alternate screen, which `terminal.read` returns as rendered; a shell returns its scrollback, so a screen's worth is read. */
const SCREEN_LINES = 80
/** A terminal opened by `terminal.create` takes a moment to mount before it can be focused. */
const FOCUS_RETRIES = 5
const FOCUS_RETRY_MS = 200
/** A workspace missing from the list is read again at most this often, so a stale id does not reset the cache on every request. */
const REFRESH_MIN_MS = 2_000

const codeOf = (error: unknown) => (error as { code?: string }).code

/**
 * The Orca projects a bot works on, as its home's bot.json links them. No host method or CLI
 * command lists a bot's projects, so the file is read; anything unreadable links none.
 */
export function linkedProjectIds(botJson: string): string[] {
  try {
    const linked = (JSON.parse(botJson) as { skillProjects?: unknown }).skillProjects
    return Array.isArray(linked) ? linked.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

const readText = (path: string) => readFile(path, 'utf8')

/** Orca's workspaces and terminals, through the plugin host. */
export function orcaWorkspaces(
  host: OrcaWorkerApi['host'],
  wait = (ms: number) => new Promise((r) => setTimeout(r, ms)),
  read = readText
) {
  const workspaces = cached(10_000, () =>
    host.call('workspace.list', {}).then((r) => r.workspaces.filter(onThisMachine))
  )
  let refreshedAt = 0
  /** The list read again for a workspace it lacks, unless it was just read. */
  const workspacesAgain = () => {
    if (Date.now() - refreshedAt < REFRESH_MIN_MS) return workspaces()
    refreshedAt = Date.now()
    return workspaces(true)
  }
  const projects = cached(60_000, () => host.call('project.list', {}).then((r) => r.projects.filter(onThisMachine)))

  const worktrees = async (fresh = false): Promise<WorktreeRow[]> =>
    (await workspaces(fresh)).flatMap((row: Workspace) =>
      row.kind === 'worktree' && row.branch !== null
        ? [
            {
              id: row.id,
              path: row.path,
              branch: shortBranch(row.branch),
              displayName: row.name,
              repoId: row.projectId ?? null
            }
          ]
        : []
    )

  /** Worktrees on this machine, the most recently active first. */
  async function recentWorktrees(): Promise<WorktreeRow[]> {
    const { workspaces: rows } = await host.call('workspace.list', { includeStatus: true })
    return rows
      .filter((row) => onThisMachine(row) && row.kind === 'worktree' && row.branch !== null)
      .sort((a, b) => (b.status?.lastActivityAt ?? 0) - (a.status?.lastActivityAt ?? 0))
      .map((row) => ({
        id: row.id,
        path: row.path,
        branch: shortBranch(row.branch!),
        displayName: row.name,
        repoId: row.projectId ?? null
      }))
  }

  /** The workspaces holding one of these terminals, among those a lookup by id or branch could not tell apart. */
  async function holdingTerminal(rows: Workspace[], terminalIds: string[]): Promise<Workspace | undefined> {
    const ids = new Set(terminalIds)
    for (const row of rows) {
      const listed = await host.call('terminal.list', { workspaceId: row.id }).catch(() => ({ terminals: [] }))
      if (listed.terminals.some((terminal) => ids.has(terminal.id))) return row
    }
    return undefined
  }

  /**
   * The workspace Orca has focused: by its id, else by one of its terminals, else by its branch
   * and name. One created since the list was read is not in it yet, so the list is read again.
   */
  async function findWorkspace(workspace: WorkspaceRef): Promise<Workspace | undefined> {
    const byId = (rows: Workspace[]) => (workspace.id ? rows.find((row) => row.id === workspace.id) : undefined)
    const found = byId(await workspaces())
    if (found) return found
    const rows = await workspacesAgain()
    const again = byId(rows)
    if (again) return again

    const branch = shortBranch(workspace.branch)
    // a folder has no branch: its terminals are what tell one folder workspace from another
    const candidates = rows.filter((row) =>
      branch ? row.branch !== null && shortBranch(row.branch) === branch : row.kind === 'folder'
    )
    if (workspace.terminalIds.length > 0) {
      const holder = await holdingTerminal(candidates, workspace.terminalIds)
      if (holder) return holder
    }
    if (!branch) return undefined
    const named = candidates.filter((row) => row.name === workspace.displayName)
    return named[0] ?? (candidates.length === 1 ? candidates[0] : undefined)
  }

  const checkouts = new Map<string, () => Promise<boolean>>()
  /**
   * Whether a workspace's own folder is the one to read. Orca gives a project added as a folder no
   * branch even when it is a Git repository, and one used through chats alone has no terminal: Git
   * is asked then. A bot's home is never read, nor a folder without a repository of its own.
   */
  async function readsOwnFolder(row: Workspace, terminalIds: string[]): Promise<boolean> {
    if (row.kind !== 'folder' || terminalIds.length > 0) return true
    if ((await botHomeOf(row, terminalIds))?.id) return false
    const known = checkouts.get(row.path) ?? cached(10_000, () => isCheckout(row.path))
    checkouts.set(row.path, known)
    return known()
  }

  /**
   * The folder of a workspace. A bot's home has none to read: its chats are found by its id, its
   * pull requests by the projects it links (`botProjects`), and its path would lend it the
   * repository of whatever folder holds it.
   */
  async function resolveWorkspaceDir(workspace: WorkspaceRef): Promise<string | null> {
    const row = await findWorkspace(workspace)
    return row && (await readsOwnFolder(row, workspace.terminalIds)) ? row.path : null
  }

  /**
   * How the `orca` CLI is told which workspace a folder is. Several folder workspaces can share one
   * folder, whose path then names none of them: the focused one is named by its id.
   */
  async function selectorOf(workspace: WorkspaceRef, dir: string): Promise<string> {
    const row = await findWorkspace(workspace)
    if (row?.kind !== 'folder' || (await samePath(row.path)) !== (await samePath(dir))) return `path:${dir}`
    return row.id.startsWith('identity:') ? row.id : `id:${row.id}`
  }

  /** A bot's home: a folder workspace without a terminal, holding the bot's bot.json. */
  async function botHomeOf(row: Workspace | undefined, terminalIds: string[]): Promise<BotHome | null> {
    if (!row || row.kind !== 'folder' || terminalIds.length > 0) return null
    const bot = botOfJson(await read(join(row.path, 'bot.json')).catch(() => ''))
    return bot ? { ...bot, workspaceId: row.id } : null
  }

  /** The bot whose home is the focused workspace, if it is one. */
  async function botHome(workspace: WorkspaceRef): Promise<BotHome | null> {
    return botHomeOf(await findWorkspace(workspace), workspace.terminalIds)
  }

  /** Every bot whose home is on this machine. */
  async function botHomes(): Promise<BotHome[]> {
    const rows = (await workspaces()).filter((row) => row.kind === 'folder')
    const found = await Promise.all(rows.map((row) => botHomeOf(row, [])))
    const seen = new Set<string>()
    return found.flatMap((bot) => (bot?.id && !seen.has(bot.id) && seen.add(bot.id) ? [bot] : []))
  }

  /**
   * The projects of a bot whose home is focused, in the order it links them: a folder workspace
   * without a terminal and with a bot.json. Any other workspace has none.
   */
  async function botProjects(workspace: WorkspaceRef): Promise<Project[]> {
    const ids = (await botHome(workspace))?.projects ?? []
    if (ids.length === 0) return []
    const known = await projects()
    return ids.flatMap((id) => known.filter((project) => project.id === id && project.kind === 'git'))
  }

  /**
   * The folders the Changes tab may show for a workspace: every worktree of its project, the
   * project's own checkout included, or for a bot's home those of every project it links and the
   * worktrees its workers work in (`workers`, by folder, from its work list). The fallback is
   * what it shows before anything is picked: the workspace's own folder, else the bot's first
   * project's checkout. No other folder is ever read or written.
   */
  async function changeCandidates(
    workspace: WorkspaceRef,
    workers: Map<string, BotWorker> = new Map()
  ): Promise<{ candidates: Candidate[]; fallback: string | null }> {
    const row = await findWorkspace(workspace)
    const known = await projects()
    const home = row && (await readsOwnFolder(row, workspace.terminalIds)) ? row : null
    const linked = home ? [] : await botProjects(workspace)
    const ids = home ? (home.projectId ? [home.projectId] : []) : linked.map((project) => project.id)
    const listed = await workspaces()
    const rows = listed.filter((each) => each.kind === 'worktree' && each.projectId && ids.includes(each.projectId))
    // a bot's workers work in worktrees of any project, linked or not
    // the work list names them by folder
    const byFolder = new Map<string, BotWorker>()
    if (!home) for (const [path, worker] of workers) byFolder.set(await samePath(path), worker)
    const workerRows: { row: Workspace; worker: BotWorker }[] = []
    for (const each of byFolder.size > 0 ? listed : []) {
      const worker = each.kind === 'worktree' ? byFolder.get(await samePath(each.path)) : undefined
      if (worker) workerRows.push({ row: each, worker })
    }
    const focusedPath = home ? await samePath(home.path) : null
    const candidates: Candidate[] = []
    const add = async (dir: string, name: string, projectId: string | null, worker: BotWorker | null = null) => {
      const key = await samePath(dir)
      const already = candidates.find((each) => each.key === key)
      if (already) {
        if (worker) already.worker = worker
        return
      }
      const project = known.find((each) => each.id === projectId)
      candidates.push({
        dir,
        key,
        name,
        project: project?.name ?? name,
        focused: key === focusedPath,
        main: project ? (await samePath(project.path)) === key : false,
        ...(worker ? { worker } : {})
      })
    }
    if (home) await add(home.path, home.name, home.projectId ?? null)
    for (const { row: each, worker } of workerRows) await add(each.path, each.name, each.projectId ?? null, worker)
    for (const each of rows) await add(each.path, each.name, each.projectId ?? null)
    for (const project of known.filter((each) => ids.includes(each.id) && each.kind === 'git')) {
      await add(project.path, project.name, project.id)
    }
    return { candidates, fallback: home?.path ?? linked[0]?.path ?? null }
  }

  /**
   * The folder a Changes request names, when it is one of the workspace's candidates, with the other
   * candidates beside it; null asks for the fallback.
   */
  async function changesPlace(
    workspace: WorkspaceRef,
    dir: string | null,
    workers: Map<string, BotWorker> = new Map()
  ): Promise<{ found: Candidate; others: Candidate[] } | null> {
    const { candidates, fallback } = await changeCandidates(workspace, workers)
    const wanted = dir ?? fallback
    if (!wanted) return null
    const key = await samePath(wanted)
    const found = candidates.find((each) => each.key === key)
    if (!found) throw new Error(t('worker.notATarget'))
    return { found, others: candidates.filter((each) => each !== found) }
  }

  const changesDir = async (...request: Parameters<typeof changesPlace>): Promise<Candidate | null> =>
    (await changesPlace(...request))?.found ?? null

  /**
   * A repository's own checkout, as opposed to a worktree Orca made beside it. Whatever cannot be
   * told apart counts as one, since a main checkout is what must never be removed.
   */
  async function isMainCheckout(dir: string): Promise<boolean> {
    const here = await samePath(dir)
    const trees = await Promise.all(
      (await worktrees()).map(async (tree) => ({ tree, path: await samePath(tree.path) }))
    )
    const tree = trees.find((each) => each.path === here)?.tree
    if (!tree) return true
    const project = (await projects()).find((each) => each.id === tree.repoId)
    if (!project) return true
    return (await samePath(project.path)) === here
  }

  /** The terminals of every workspace in a folder; several folder workspaces can share one, and one removed since the list was read has none. */
  async function terminalsIn(dir: string, withAgents = false): Promise<TerminalRow[]> {
    const key = await samePath(dir)
    const rows = await Promise.all((await workspaces()).map(async (row) => ({ ...row, key: await samePath(row.path) })))
    const here = rows.filter((row) => row.key === key)
    const lists = await Promise.all(
      here.map(async ({ id }) => {
        const [{ terminals }, running] = await Promise.all([
          host.call('terminal.list', { workspaceId: id }).catch(() => ({ terminals: [] })),
          withAgents
            ? host
                .call('agents.list', { workspaceId: id })
                .then((r) => r.agents)
                .catch(() => [])
            : []
        ])
        return terminals.map((terminal) => {
          const row = running.find((each) => each.terminalId === terminal.id)
          return {
            handle: terminal.id,
            agentIdentity: row?.agent ?? null,
            ...(row ? { running: { workspaceId: id, state: row.state } } : {})
          }
        })
      })
    )
    return lists.flat()
  }

  /** Shows a terminal's workspace and its tab in Orca, as clicking it does; a newer focus request can win. */
  async function showTerminal(handle: string, retries = 0): Promise<{ opened: boolean }> {
    for (let attempt = 0; ; attempt++) {
      try {
        const { focused } = await host.call('terminal.focus', { terminalId: handle })
        return { opened: focused }
      } catch (error) {
        if (codeOf(error) !== 'action_failed') throw error
        if (attempt >= retries) throw new Error(t('exec.terminalClosed'))
        await wait(FOCUS_RETRY_MS)
      }
    }
  }

  /** Reveals a worktree the way Orca does, by focusing one of its terminals; a new one is opened when it has none. */
  async function revealWorktree(tree: WorktreeRow, title: string): Promise<{ opened: boolean }> {
    const [terminal] = await terminalsIn(tree.path)
    if (terminal) return showTerminal(terminal.handle)
    const { terminalId } = await host.call('terminal.create', { workspaceId: tree.id, title })
    return showTerminal(terminalId, FOCUS_RETRIES)
  }

  /** What a terminal shows now. */
  async function screenOf(handle: string): Promise<string> {
    return (await host.call('terminal.read', { terminalId: handle, maxLines: SCREEN_LINES })).lines.join('\n')
  }

  return {
    worktrees,
    recentWorktrees,
    projects,
    resolveWorkspaceDir,
    selectorOf,
    botHome,
    botHomes,
    botProjects,
    changeCandidates,
    changesDir,
    changesPlace,
    isMainCheckout,
    terminalsIn,
    showTerminal,
    revealWorktree,
    screenOf
  }
}

export type OrcaWorkspaces = ReturnType<typeof orcaWorkspaces>

/**
 * A path from the PR, normalized relative to the worktree. GitHub paths use forward slashes, so a
 * backslash, a parent segment, an absolute path or a leading dash (read as a CLI option) is refused.
 */
export function insideWorktree(dir: string, path: string): string | null {
  if (!path || path.startsWith('-') || path.includes('\\') || /^[a-z]:/i.test(path)) return null
  if (posix.isAbsolute(path) || win32.isAbsolute(path) || path.split('/').includes('..')) return null
  const rel = relative(dir, resolve(dir, path))
  return rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel : null
}

/** `orca file open` stays: the host's `editor.open` takes no line, and a review comment opens at its line. */
export async function openFile(
  dir: string,
  selector: string,
  path: string,
  line: number | null
): Promise<{ opened: boolean }> {
  const target = insideWorktree(dir, path)
  if (!target) throw new Error(t('exec.outsideWorktree'))
  const args = ['file', 'open', target, '--worktree', selector, '--focus']
  if (line && line > 0) args.push('--line', String(line))
  await orcaJson(args)
  return { opened: true }
}

/**
 * Opens a change's diff in Orca's own diff tab, in the main area, as clicking it in Orca's Source
 * Control does: `orca file diff` reads the file from the worktree, so even a huge one never passes
 * through the panel. Staged changes open the staged diff.
 */
export async function openDiff(
  dir: string,
  selector: string,
  path: string,
  staged: boolean
): Promise<{ opened: boolean }> {
  const target = insideWorktree(dir, path)
  if (!target) throw new Error(t('exec.outsideWorktree'))
  const args = ['file', 'diff', target, ...(staged ? ['--staged'] : []), '--worktree', selector, '--focus']
  await orcaJson(args, 30_000)
  return { opened: true }
}

/**
 * Removes a merged PR's worktree the way Orca's own "Delete Workspace" does: its archive hooks run,
 * uncommitted changes block it, and the local branch goes only when Git proves it merged. No host
 * method removes a workspace, so the CLI does.
 */
export async function removeWorktree(dir: string, branch: 'delete' | 'keep' = 'delete'): Promise<void> {
  // archive hooks and stopping the workspace's terminals take longer than a list
  await orcaJson(removalArgs(dir, branch), 110_000)
}

/** How Orca is asked to remove a worktree: never with `--force`, which skips its own checks. */
export const removalArgs = (dir: string, branch: 'delete' | 'keep'): string[] => [
  'worktree',
  'rm',
  '--worktree',
  `path:${dir}`,
  ...(branch === 'delete' ? ['--delete-branch'] : []),
  '--run-hooks'
]

/**
 * The agent to show for a worktree: the one whose question names the pull request, else its first
 * agent. A plain shell is no agent: the worktree itself is then what there is to open.
 */
export function agentTerminal(rows: TerminalRow[], asking: string[]): { terminalId: string | null; asking: boolean } {
  const agents = rows.flatMap((row) => (row.agentIdentity ? [row.handle] : []))
  const asker = agents.find((handle) => asking.includes(handle))
  return { terminalId: asker ?? agents[0] ?? null, asking: asker !== undefined }
}
