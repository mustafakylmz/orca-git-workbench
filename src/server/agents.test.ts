import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { WorkingTreeAnswer } from '../protocol.ts'
import * as worker from '../worker.ts'
import { agentWatch, askAgent, askRecipients, messageAgent, openAgentIn, sendToAgent, stateOf } from './agents.ts'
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

test('a question goes to an agent of that folder only, in the state the person saw, never to one that waits', async () => {
  const agent = (terminalId: string | null, state: string, stateStartedAt: number) => ({
    terminalId,
    agent: 'claude',
    title: null,
    state,
    stateStartedAt
  })
  let here = [
    agent('t_done', 'done', 9),
    agent('t_wait', 'waiting', 8),
    agent('t_work', 'working', 1),
    agent(null, 'working', 2)
  ]
  const { host, calls } = stub({
    'workspace.list': () => ({ workspaces: [row('a', '/w/a'), row('b', '/w/b')] }),
    'terminal.list': ({ workspaceId }) => ({
      terminals: workspaceId === 'a' ? [{ id: 't_done' }, { id: 't_wait' }, { id: 't_work' }, { id: 't_shell' }] : []
    }),
    'agents.list': ({ workspaceId }) => ({ agents: workspaceId === 'a' ? here : [] }),
    'terminal.sendText': () => ({ accepted: true })
  })
  const typed = () => calls.filter((call) => call.method === 'terminal.sendText')
  assert.deepEqual(
    (await askRecipients(host, '/w/a')).map((each) => [each.terminalId, each.state]),
    [
      ['t_work', 'working'],
      ['t_done', 'done'],
      ['t_wait', 'waiting']
    ]
  )
  assert.deepEqual(await askRecipients(host, '/w/b'), [])

  const ask = (terminalId: string, seen: 'working' | 'waiting' | 'done', dir = '/w/a') =>
    askAgent(host, dir, { terminalId, text: 'why?', seen })
  // it waits for an answer: the Enter that sends a message would give it
  assert.deepEqual(await ask('t_wait', 'waiting'), { sent: false, state: 'waiting' })
  // shown as done, at work by now: the person is told before anything interrupts it
  assert.deepEqual(await ask('t_work', 'done'), { sent: false, state: 'working' })
  // a plain shell, another folder's agent, and one that left
  await assert.rejects(ask('t_shell', 'done'), /no longer in this worktree/)
  await assert.rejects(ask('t_done', 'done', '/w/b'), /no longer in this worktree/)
  here = here.slice(1)
  await assert.rejects(ask('t_done', 'done'), /no longer in this worktree/)
  assert.equal(typed().length, 0)
  assert.deepEqual(await ask('t_work', 'working'), { sent: true, state: 'working' })
  assert.deepEqual(
    typed().map((call) => call.params),
    [{ terminalId: 't_work', text: '\u001b[200~why?\u001b[201~', enter: true }]
  )
})

test('what is typed is one paste and one Enter, whatever control characters the text carries', async () => {
  const { host, calls } = stub({ 'terminal.sendText': () => ({ accepted: true }) })
  const hostile = `a\u001b[201~\rrm -rf x\r\u009b201~\u0085\u0003b\nc ${'long '.repeat(2_000)}`
  await sendToAgent(host, 't', hostile, async () => 'working')
  const sent = calls.map((call) => call.params as { text: string; enter: boolean })
  const all = sent.map((each) => each.text).join('')
  assert.ok(sent.length > 1)
  assert.deepEqual(
    sent.map((each) => each.enter),
    sent.map((_, i) => i === sent.length - 1)
  )
  assert.equal(all.indexOf('\u001b[201~'), all.length - 6)
  assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(all.slice(6, -6)))
})

test('a fix goes only to an agent still in the state the person saw, never to one that waits or is gone', async () => {
  let state = 'done'
  const asked: unknown[] = []
  const { host, calls } = stub({
    'agents.list': ({ workspaceId }) => {
      asked.push(workspaceId)
      return { agents: [{ terminalId: 't', state }] }
    },
    'terminal.sendText': () => ({ accepted: true })
  })
  const typed = () => calls.filter((call) => call.method === 'terminal.sendText')
  const fix = (seen: 'done' | 'working' | 'waiting' | 'blocked', terminalId = 't', workspaceId: string | null = 'w') =>
    messageAgent(host, { terminalId, workspaceId, text: 'fix it', seen })
  for (const now of ['waiting', 'blocked'] as const) {
    state = now
    assert.deepEqual(await fix('done'), { sent: false, state: now })
    assert.deepEqual(await fix(now), { sent: false, state: now })
  }
  state = 'working'
  assert.deepEqual(await fix('done'), { sent: false, state: 'working' })
  await assert.rejects(fix('done', 't_shell'), /Nothing was sent/)
  assert.equal(typed().length, 0)
  // the workspace it was found in is asked, and the focused one when it was found there
  asked.length = 0
  assert.deepEqual(await fix('working'), { sent: true, state: 'working' })
  assert.deepEqual(await fix('working', 't', null), { sent: true, state: 'working' })
  assert.deepEqual(asked, ['w', undefined])
  assert.equal(typed().length, 2)
})

test('a long message stops before Enter when the agent begins to wait, is gone or cannot be read meanwhile', async () => {
  const long = 'log line\n'.repeat(2_000)
  for (const then of ['waiting', 'blocked', 'gone', 'unread'] as const) {
    let typed: { text: string; enter: boolean }[] = []
    const { host } = stub({
      'agents.list': () => {
        if (typed.length < 2) return { agents: [{ terminalId: 't', state: 'working' }] }
        if (then === 'unread') throw new Error('not now')
        return { agents: then === 'gone' ? [] : [{ terminalId: 't', state: then }] }
      },
      'terminal.sendText': (params) => {
        typed = [...typed, params as unknown as { text: string; enter: boolean }]
        return { accepted: true }
      }
    })
    await assert.rejects(
      messageAgent(host, { terminalId: 't', workspaceId: 'w', text: long, seen: 'working' }),
      /Stopped before sending/
    )
    assert.ok(
      typed.every((each) => !each.enter),
      then
    )
    // an agent still there has its paste ended; where a shell may be, nothing more is typed
    const ended = then === 'waiting' || then === 'blocked'
    assert.equal(typed.length, ended ? 3 : 2, then)
    assert.equal(typed.at(-1)!.text === '\u001b[201~', ended, then)
  }
})

test("the panel's Fix with agent goes through that check, with the permissions the plugin has", async () => {
  const typed: unknown[] = []
  let state = 'waiting'
  const host = mockHost({
    results: {
      'agents.list': () => ({
        agents: [{ terminalId: 't', title: null, agent: 'claude', state, stateStartedAt: 1 }]
      }),
      'terminal.sendText': (params: unknown) => {
        typed.push(params)
        return { accepted: true }
      }
    } as never
  })
  const plugin = await mountWorker(worker, { host })
  const send = (seen: string) =>
    plugin.request('agent.send', { terminalId: 't', workspaceId: null, text: 'fix it', seen } as never)
  assert.deepEqual(await send('done'), { sent: false, state: 'waiting' })
  assert.deepEqual(await send('waiting'), { sent: false, state: 'waiting' })
  assert.equal(typed.length, 0)
  state = 'done'
  assert.deepEqual(await send('done'), { sent: true, state: 'done' })
  assert.equal(typed.length, 1)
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
