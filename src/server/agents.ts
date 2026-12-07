// The agents of a worktree: where one is at work or waits for an answer, showing it, and typing it a
// question. The states are Orca's sidebar's. One host call answers
// for every workspace; it is made again only when Orca says some agent's status changed, or after a
// while. A workspace whose status Orca does not give has none here: nothing is ever guessed.
import type { OrcaWorkerApi } from 'orca/worker'
import { t } from '../i18n.ts'
import type { AgentRunState, AgentState, AskRecipient } from '../protocol.ts'
import { pointerTo, questionAbout } from '../ui/agent-text.ts'
import { keepMessage } from './message-file.ts'
import { samePath } from './workspace.ts'

type Host = OrcaWorkerApi['host']

/** With no event heard, the states are read again past this age. */
const STATES_MAX_AGE_MS = 10_000

/** Orca's word for a workspace, as one of the two the panel shows; any other shows nothing. */
export function stateOf(state: string | undefined): AgentState | null {
  if (state === 'working') return 'working'
  // Orca's sidebar says `permission` when an agent needs a person, be it an approval or an answer
  return state === 'permission' ? 'waiting' : null
}

export function agentWatch(host: Host, now: () => number = Date.now) {
  let last: { at: number; states: Promise<Map<string, AgentState>> } | null = null

  async function read(): Promise<Map<string, AgentState>> {
    const { workspaces } = await host.call('workspace.list', { includeStatus: true })
    const states = new Map<string, AgentState>()
    for (const row of workspaces) {
      if (row.hostId !== null && row.hostId !== 'local') continue
      const state = stateOf(row.status?.state)
      if (!state) continue
      const key = await samePath(row.path)
      // two workspaces can share a folder: the one that waits for a person is the one to show
      if (states.get(key) !== 'waiting') states.set(key, state)
    }
    return states
  }

  return {
    /** The states by folder, as `samePath` spells it; none when Orca cannot say. */
    states(): Promise<Map<string, AgentState>> {
      if (!last || now() - last.at > STATES_MAX_AGE_MS) {
        last = { at: now(), states: read().catch(() => new Map<string, AgentState>()) }
      }
      return last.states
    },
    /** An agent's status changed somewhere: what was read is no longer good. */
    moved(): void {
      last = null
    }
  }
}

type Workspaces = Awaited<ReturnType<typeof listed>>
const listed = async (host: Host) => (await host.call('workspace.list', {})).workspaces

/** An agent running in a terminal of a folder. */
type Running = { terminalId: string; workspaceId: string; name: string; state: AgentRunState; at: number }

/** The workspaces in a folder on this machine, and the agents in their terminals. */
async function agentsIn(host: Host, dir: string): Promise<{ workspaces: Workspaces; agents: Running[] }> {
  const key = await samePath(dir)
  const workspaces: Workspaces = []
  for (const row of await listed(host))
    if ((row.hostId === null || row.hostId === 'local') && (await samePath(row.path)) === key) workspaces.push(row)
  const agents: Running[] = []
  for (const { id } of workspaces) {
    const [{ terminals }, { agents: rows }] = await Promise.all([
      host.call('terminal.list', { workspaceId: id }).catch(() => ({ terminals: [] })),
      host.call('agents.list', { workspaceId: id }).catch(() => ({ agents: [] }))
    ])
    // an Orca that does not take the workspace answers for the focused one: only this folder's terminals count
    const here = new Set(terminals.map((terminal) => terminal.id))
    for (const { terminalId, agent, title, state, stateStartedAt } of rows)
      if (terminalId && here.has(terminalId))
        agents.push({ terminalId, workspaceId: id, name: agent ?? title ?? '', state, at: stateStartedAt })
  }
  return { workspaces, agents }
}

const NEEDS_A_PERSON: AgentRunState[] = ['blocked', 'waiting']
/** The order an agent is looked for in: one that needs a person, one at work, one that is done. */
const byNeed = (first: AgentRunState[]) => (a: Running, b: Running) =>
  first.indexOf(a.state) - first.indexOf(b.state) || b.at - a.at

/**
 * Shows the agent of a folder in Orca: the terminal of the one that waits for a person, else of one at
 * work, else of any. An agent in a chat has no terminal, so its workspace is shown instead.
 */
export async function openAgentIn(host: Host, dir: string): Promise<{ opened: boolean }> {
  const { workspaces, agents } = await agentsIn(host, dir)
  const [first] = agents.sort(byNeed([...NEEDS_A_PERSON, 'working', 'done']))
  if (first) return { opened: (await host.call('terminal.focus', { terminalId: first.terminalId })).focused }
  if (!workspaces[0]) return { opened: false }
  return host.call('workspace.open', { workspaceId: workspaces[0].id })
}

/** The agents a question about a folder's changes can go to, those at work first: they most likely know. */
export async function askRecipients(host: Host, dir: string): Promise<AskRecipient[]> {
  const { agents } = await agentsIn(host, dir)
  return agents.sort(byNeed(['working', 'done', ...NEEDS_A_PERSON])).map(({ terminalId, name, state }) => ({
    terminalId,
    label: `${name || t('store.agent')} (${t('store.agentState', state)})`,
    state
  }))
}

/** What the agent in a terminal does now, as its workspace (null: the focused one) says; null when none is there. */
async function stateNow(host: Host, workspaceId: string | null, terminalId: string): Promise<AgentRunState | null> {
  const { agents } = await host.call('agents.list', workspaceId === null ? {} : { workspaceId })
  return agents.find((each) => each.terminalId === terminalId)?.state ?? null
}

/** Whether a terminal of the focused workspace is on this machine, where the agent can read our files. */
async function onThisMachine(host: Host, terminalId: string): Promise<boolean> {
  const rows = (await listed(host)).filter((row) => row.hostId === null || row.hostId === 'local')
  const holds = await Promise.all(
    rows.map(({ id }) =>
      host.call('terminal.list', { workspaceId: id }).then(
        ({ terminals }) => terminals.some((terminal) => terminal.id === terminalId),
        () => false
      )
    )
  )
  return holds.includes(true)
}

type Message = { terminalId: string; workspaceId: string | null; text: string; seen: AgentRunState }

/**
 * Gives an agent a message, if it is still in the state the person saw. Never one that waits for an
 * answer: the Enter that sends the message would be that answer, and could approve something. The text
 * itself stays in a file, whatever it holds, and one fixed line that says where is typed; only a line
 * drafted here from cleaned names (`drafted`) is typed as it is.
 */
export async function messageAgent(
  host: Host,
  { terminalId, workspaceId, text, seen }: Message,
  drafted = false
): Promise<{ sent: boolean; state: AgentRunState }> {
  const typed = drafted && text.length <= TYPED_CHARS
  if (!typed && workspaceId === null && !(await onThisMachine(host, terminalId))) throw new Error(t('ask.notHere'))
  const kept = typed ? null : await keepMessage(text)
  let sent = false
  try {
    // the last thing looked at before it is typed
    const state = await stateNow(host, workspaceId, terminalId)
    if (!state) throw new Error(t('ask.gone'))
    if (state !== seen || NEEDS_A_PERSON.includes(state)) return { sent, state }
    sent = (await typeLine(host, terminalId, kept ? pointerTo(kept.file) : text)).accepted
    if (!sent) throw new Error(t('store.notAccepted'))
    return { sent, state }
  } finally {
    if (!sent) await kept?.forget()
  }
}

/** Gives a question about these files to an agent of this folder, and to no other. */
export async function askAgent(
  host: Host,
  dir: string,
  { terminalId, text, seen, paths }: Omit<Message, 'workspaceId'> & { paths: string[] }
): Promise<{ sent: boolean; state: AgentRunState }> {
  const agent = (await agentsIn(host, dir)).agents.find((each) => each.terminalId === terminalId)
  if (!agent) throw new Error(t('ask.gone'))
  // words the person changed are theirs, and can be a command as well as any other text
  const drafted = paths.length > 0 && text === questionAbout(paths)
  return messageAgent(host, { terminalId, workspaceId: agent.workspaceId, text, seen }, drafted)
}

/** `terminal.sendText` takes at most 4,000 characters, the marks of a paste among them. */
const TYPED_CHARS = 3_900
const PASTE_START = '\u001b[200~'
const PASTE_END = '\u001b[201~'

/** Types one line as a paste, which an agent's TUI takes whole, and presses Enter, all in one call. */
function typeLine(host: Host, terminalId: string, line: string): Promise<{ accepted: boolean }> {
  return host.call('terminal.sendText', { terminalId, text: `${PASTE_START}${line}${PASTE_END}`, enter: true })
}
