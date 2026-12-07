// The agents of a worktree: where one is at work or waits for an answer, showing it, and typing it a
// question. The states are Orca's sidebar's. One host call answers
// for every workspace; it is made again only when Orca says some agent's status changed, or after a
// while. A workspace whose status Orca does not give has none here: nothing is ever guessed.
import type { OrcaWorkerApi } from 'orca/worker'
import { t } from '../i18n.ts'
import type { AgentRunState, AgentState, AskRecipient } from '../protocol.ts'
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

/**
 * Types a message to an agent, if it is still in the state the person saw. Never to one that waits for
 * an answer: the Enter that sends the message would be that answer, and could approve something. A long
 * message takes several calls, so the agent is looked at again before each.
 */
export async function messageAgent(
  host: Host,
  {
    terminalId,
    workspaceId,
    text,
    seen
  }: { terminalId: string; workspaceId: string | null; text: string; seen: AgentRunState }
): Promise<{ sent: boolean; state: AgentRunState }> {
  const state = await stateNow(host, workspaceId, terminalId)
  if (!state) throw new Error(t('ask.gone'))
  if (state !== seen || NEEDS_A_PERSON.includes(state)) return { sent: false, state }
  // a state that cannot be read is no state to press Enter in
  const look = () => stateNow(host, workspaceId, terminalId).catch(() => null)
  const { accepted } = await sendToAgent(host, terminalId, text, look)
  if (!accepted) throw new Error(t('store.notAccepted'))
  return { sent: true, state }
}

/** Types a question to an agent of this folder, and to no other. */
export async function askAgent(
  host: Host,
  dir: string,
  { terminalId, text, seen }: { terminalId: string; text: string; seen: AgentRunState }
): Promise<{ sent: boolean; state: AgentRunState }> {
  const agent = (await agentsIn(host, dir)).agents.find((each) => each.terminalId === terminalId)
  if (!agent) throw new Error(t('ask.gone'))
  return messageAgent(host, { terminalId, workspaceId: agent.workspaceId, text, seen })
}

/** `terminal.sendText` takes at most this many characters per call. */
const SEND_CHUNK = 4_000
const PASTE_START = '\u001b[200~'
const PASTE_END = '\u001b[201~'

/**
 * Agent TUIs read typed newlines as Enter, so a multi-line message goes in as one bracketed paste,
 * split across calls when it is long, and is submitted once at the end. Between the calls `look` says
 * what the agent does: once it waits for an answer, or is gone and a shell may be there, Enter is not
 * pressed and the rest is not typed.
 */
export async function sendToAgent(
  host: Host,
  terminalId: string,
  text: string,
  look: () => Promise<AgentRunState | null>
): Promise<{ accepted: boolean }> {
  // a log or comment carrying ESC[201~ would end the paste early and submit the rest line by line
  const safe = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
  const pasted = `${PASTE_START}${safe}${PASTE_END}`
  for (let at = 0; at < pasted.length; at += SEND_CHUNK) {
    const last = at + SEND_CHUNK >= pasted.length
    const state = at === 0 ? 'working' : await look()
    if (!state || NEEDS_A_PERSON.includes(state)) {
      // the agent still reads a paste: it ends here, or the person's own keys would go into it
      if (state) await host.call('terminal.sendText', { terminalId, text: PASTE_END, enter: false }).catch(() => null)
      throw new Error(t('ask.stopped'))
    }
    const { accepted } = await host.call('terminal.sendText', {
      terminalId,
      text: pasted.slice(at, at + SEND_CHUNK),
      enter: last
    })
    if (!accepted) return { accepted: false }
  }
  return { accepted: true }
}
