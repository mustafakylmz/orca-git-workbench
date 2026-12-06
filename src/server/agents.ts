// Where an agent is at work or waits for an answer, as Orca's sidebar knows it. One host call answers
// for every workspace; it is made again only when Orca says some agent's status changed, or after a
// while. A workspace whose status Orca does not give has none here: nothing is ever guessed.
import type { OrcaWorkerApi } from 'orca/worker'
import type { AgentState } from '../protocol.ts'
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

/**
 * Shows the agent of a folder in Orca: the terminal of the one that waits for a person, else of one at
 * work, else of any. An agent in a chat has no terminal, so its workspace is shown instead.
 */
export async function openAgentIn(host: Host, dir: string): Promise<{ opened: boolean }> {
  const key = await samePath(dir)
  const { workspaces } = await host.call('workspace.list', {})
  const rows: typeof workspaces = []
  for (const row of workspaces)
    if ((row.hostId === null || row.hostId === 'local') && (await samePath(row.path)) === key) rows.push(row)
  const order = ['blocked', 'waiting', 'working', 'done']
  const found: { terminalId: string; rank: number; at: number }[] = []
  for (const { id } of rows) {
    const [{ terminals }, { agents }] = await Promise.all([
      host.call('terminal.list', { workspaceId: id }).catch(() => ({ terminals: [] })),
      host.call('agents.list', { workspaceId: id }).catch(() => ({ agents: [] }))
    ])
    // an Orca that does not take the workspace answers for the focused one: only this folder's terminals count
    const here = new Set(terminals.map((terminal) => terminal.id))
    for (const { terminalId, state, stateStartedAt } of agents)
      if (terminalId && here.has(terminalId)) found.push({ terminalId, rank: order.indexOf(state), at: stateStartedAt })
  }
  found.sort((a, b) => a.rank - b.rank || b.at - a.at)
  if (found[0]) return { opened: (await host.call('terminal.focus', { terminalId: found[0].terminalId })).focused }
  if (!rows[0]) return { opened: false }
  return host.call('workspace.open', { workspaceId: rows[0].id })
}
