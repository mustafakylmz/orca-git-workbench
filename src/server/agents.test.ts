import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { WorkingTreeAnswer } from '../protocol.ts'
import * as worker from '../worker.ts'
import { agentWatch, openAgentIn, stateOf } from './agents.ts'
import { run } from './exec.ts'
import { samePath } from './workspace.ts'

type Answers = Record<string, (params: { workspaceId?: string; terminalId?: string }) => unknown>

function stub(answers: Answers) {
  const calls: { method: string; params: Record<string, unknown> }[] = []
  const host = {
    call: async (method: string, params: Record<string, unknown> = {}) => {
      calls.push({ method, params })
      const answer = answers[method]
      if (!answer) throw new Error(`unknown ${method}`)
      return answer(params)
    }
  } as unknown as Parameters<typeof agentWatch>[0]
  return { host, calls }
}

const row = (id: string, path: string, state?: string, hostId: string | null = 'local') => ({
  id,
  kind: 'worktree',
  name: id,
  path,
  branch: 'main',
  projectId: 'p1',
  hostId,
  ...(state ? { status: { state, unread: false, terminalCount: 1, lastActivityAt: 1 } } : {})
})

test('only working and waiting are shown; any other or unknown state shows nothing', () => {
  assert.deepEqual(['working', 'permission', 'done', 'active', 'inactive', 'new word', undefined].map(stateOf), [
    'working',
    'waiting',
    null,
    null,
    null,
    null,
    null
  ])
})

test('one call answers for every worktree, made again on an event or after a while, and a failure shows nothing', async () => {
  let time = 0
  let fail = false
  const { host, calls } = stub({
    'workspace.list': () => {
      if (fail) throw new Error('not now')
      return {
        workspaces: [
          row('a', '/w/a', 'working'),
          row('b', '/w/b', 'permission'),
          row('c', '/w/c', 'done'),
          row('d', '/w/d'),
          // two workspaces in one folder: the one that needs a person shows
          row('e1', '/w/e', 'permission'),
          row('e2', '/w/e', 'working'),
          // the same path on another machine is another folder
          row('far', '/w/c', 'working', 'ssh:box')
        ]
      }
    }
  })
  const watch = agentWatch(host, () => time)
  const states = async () => Object.fromEntries(await watch.states())
  const at = (path: string) => samePath(path)
  assert.deepEqual(await states(), {
    [await at('/w/a')]: 'working',
    [await at('/w/b')]: 'waiting',
    [await at('/w/e')]: 'waiting'
  })
  for (let i = 0; i < 5; i++) await watch.states()
  assert.equal(calls.length, 1)
  watch.moved()
  await watch.states()
  assert.equal(calls.length, 2)
  time += 10_001
  await watch.states()
  assert.equal(calls.length, 3)
  fail = true
  watch.moved()
  assert.deepEqual(await states(), {})
})

test('Open agent shows the one that waits, then one at work, only in that folder; a chat shows its workspace', async () => {
  const agents: Record<string, { terminalId: string | null; state: string; stateStartedAt: number }[]> = {
    a: [
      { terminalId: 't_done', state: 'done', stateStartedAt: 9 },
      { terminalId: 't_work', state: 'working', stateStartedAt: 5 },
      { terminalId: 't_wait', state: 'waiting', stateStartedAt: 1 }
    ],
    chat: [{ terminalId: null, state: 'working', stateStartedAt: 5 }],
    // an Orca that does not take the workspace answers for the focused one
    old: [{ terminalId: 't_elsewhere', state: 'working', stateStartedAt: 5 }]
  }
  const { host, calls } = stub({
    'workspace.list': () => ({ workspaces: [row('a', '/w/a'), row('chat', '/w/chat'), row('old', '/w/old')] }),
    'terminal.list': ({ workspaceId }) => ({
      terminals: workspaceId === 'a' ? [{ id: 't_done' }, { id: 't_work' }, { id: 't_wait' }] : []
    }),
    'agents.list': ({ workspaceId }) => ({ agents: agents[workspaceId!] }),
    'terminal.focus': () => ({ focused: true }),
    'workspace.open': () => ({ opened: true })
  })
  const shown = async (dir: string) => {
    calls.length = 0
    const { opened } = await openAgentIn(host, dir)
    const last = calls.at(-1)!
    return [opened, last.method, last.params.terminalId ?? last.params.workspaceId]
  }
  assert.deepEqual(await shown('/w/a'), [true, 'terminal.focus', 't_wait'])
  agents.a!.pop()
  assert.deepEqual(await shown('/w/a'), [true, 'terminal.focus', 't_work'])
  assert.deepEqual(await shown('/w/chat'), [true, 'workspace.open', 'chat'])
  assert.deepEqual(await shown('/w/old'), [true, 'workspace.open', 'old'])
  assert.deepEqual(await openAgentIn(host, '/w/nowhere'), { opened: false })
})

test('the Changes answer says where an agent works among the folders it lists, and only those', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-gw-agents-'))
  const git = (dir: string, ...args: string[]) => run('git', ['-C', dir, ...args])
  const [main, siren, idle] = ['crm', 'siren', 'idle'].map((name) => join(root, name)) as [string, string, string]
  await run('git', ['init', '-q', '-b', 'main', main])
  await git(main, '-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '-q', '--allow-empty', '-m', 'first')
  await git(main, 'worktree', 'add', '-q', '-b', 'siren', siren)
  await git(main, 'worktree', 'add', '-q', '-b', 'idle', idle)
  const host = mockHost({
    results: {
      'workspace.list': {
        truncated: false,
        workspaces: [
          row('w-main', main, 'working'),
          row('w-siren', siren, 'permission'),
          row('w-idle', idle, 'inactive'),
          { ...row('w-other', root, 'working'), projectId: 'p2' }
        ]
      } as never,
      'project.list': {
        truncated: false,
        projects: [{ id: 'p1', name: 'crm', path: main, kind: 'git', hostId: 'local' }]
      }
    }
  })
  const plugin = await mountWorker(worker, { host })
  const workspace = { id: 'w-main', branch: 'main', displayName: 'crm', terminalIds: ['t'] }
  const answer = (await plugin.request('changes.get', { workspace, dir: null })) as WorkingTreeAnswer
  assert.ok(answer.status === 'ready')
  assert.deepEqual(answer.agents, [
    { dir: main, state: 'working' },
    { dir: siren, state: 'waiting' }
  ])
  // the access the plugin already has is enough to show an agent, in a terminal or in a chat
  host.respond('terminal.list', { truncated: false, terminals: [{ id: 't_siren' }] })
  host.respond('agents.list', {
    agents: [{ terminalId: 't_siren', title: null, agent: 'claude', state: 'waiting', stateStartedAt: 1 }]
  })
  host.respond('terminal.focus', { focused: true })
  assert.deepEqual(await plugin.request('agent.openIn', { workspace, dir: siren }), { opened: true })
  host.respond('agents.list', { agents: [] })
  host.respond('workspace.open', { opened: true })
  assert.deepEqual(await plugin.request('agent.openIn', { workspace, dir: siren }), { opened: true })
  assert.deepEqual(
    [host.callsOf('terminal.focus'), host.callsOf('workspace.open'), host.refusals],
    [[{ terminalId: 't_siren' }], [{ workspaceId: 'w-siren' }], []]
  )
  // only a folder the picker lists can be asked for
  await assert.rejects(plugin.request('agent.openIn', { workspace, dir: root }), /not one of this project/)
})
