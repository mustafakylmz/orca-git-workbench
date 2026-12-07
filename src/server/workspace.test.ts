import { mkdir, mkdtemp, realpath, symlink, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, hostError, test } from 'orca/testing'
import { spellings } from '../test/spellings.ts'
import { agentTerminal, chatSessions, insideWorktree, linkedProjectIds, orcaWorkspaces, samePath } from './workspace.ts'

test('a PR file opens only inside its worktree', () => {
  assert.equal(insideWorktree('/repo', 'src/app.ts'), 'src/app.ts')
  assert.equal(insideWorktree('/repo', 'src/./lib/app.ts'), 'src/lib/app.ts')
  assert.equal(insideWorktree('/repo', 'src/lib/../app.ts'), null)
  assert.equal(insideWorktree('/repo', '../etc/passwd'), null)
  assert.equal(insideWorktree('/repo', 'src/../../etc'), null)
  assert.equal(insideWorktree('/repo', '/etc/passwd'), null)
  assert.equal(insideWorktree('/repo', 'C:\\Windows\\win.ini'), null)
  assert.equal(insideWorktree('/repo', '\\\\server\\share'), null)
  assert.equal(insideWorktree('/repo', ''), null)
  assert.equal(insideWorktree('/repo', '..\\..\\etc'), null)
  assert.equal(insideWorktree('/repo', '--help'), null)
  assert.equal(insideWorktree('/repo', '..notes.md'), '..notes.md')
})

test('the agent of a worktree is the one asking about the pull request, then its first agent', () => {
  const rows = [
    { handle: 'term_shell', agentIdentity: null },
    { handle: 'term_a', agentIdentity: 'claude' },
    { handle: 'term_b', agentIdentity: 'claude' }
  ]
  assert.deepEqual(agentTerminal(rows, ['term_b']), { terminalId: 'term_b', asking: true })
  assert.deepEqual(agentTerminal(rows, []), { terminalId: 'term_a', asking: false })
  // a question from a terminal that is not an agent of this worktree changes nothing
  assert.deepEqual(agentTerminal(rows, ['term_elsewhere']), { terminalId: 'term_a', asking: false })
})

test('a worktree with only a shell has no agent to open', () => {
  assert.deepEqual(agentTerminal([{ handle: 'term_shell' }], ['term_shell']), { terminalId: null, asking: false })
  assert.deepEqual(agentTerminal([], []), { terminalId: null, asking: false })
})

test('a bot has no terminal and no branch: its chats are found by its workspace', () => {
  const bot = { id: 'folder:bot-a', branch: '', displayName: 'Dependency updates', terminalIds: [] }
  const rows = [
    { kind: 'chat', worktreeId: 'folder:bot-a', orcaSessionId: 'chat-a' },
    { kind: 'chat', worktreeId: 'folder:bot-b', orcaSessionId: 'chat-b' },
    // a terminal agent is read from its screen, and a chat Orca gives no session cannot be read
    { kind: 'terminal', worktreeId: 'folder:bot-a', orcaSessionId: null },
    { kind: 'chat', worktreeId: 'folder:bot-a', orcaSessionId: null }
  ]
  assert.deepEqual(chatSessions(rows, bot), ['chat-a'])
  assert.deepEqual(chatSessions(rows, { ...bot, id: null }), [])
})

type Params = { workspaceId?: string; terminalId?: string; maxLines?: number; title?: string }

/** A host answering each method from a function of its params, recording every call. */
function stubHost(answers: Record<string, (params: Params) => unknown>) {
  const calls: { method: string; params: Params }[] = []
  const host = {
    call: async (method: string, params: Params) => {
      calls.push({ method, params })
      const answer = answers[method]
      if (!answer) throw hostError('unknown_method', method)
      return answer(params)
    }
  } as never
  return { host, calls }
}

const noWait = async () => undefined

const WORKSPACES = [
  { id: 'wt-a', kind: 'worktree', name: 'Feature', path: '/work/a', branch: 'refs/heads/feat/a', hostId: 'local' },
  { id: 'wt-a2', kind: 'worktree', name: 'Other', path: '/work/a2', branch: 'feat/a', hostId: 'local' },
  {
    id: 'wt-main',
    kind: 'worktree',
    name: 'main',
    path: '/work/repo',
    branch: 'main',
    projectId: 'p1',
    hostId: 'local'
  },
  { id: 'folder:bot', kind: 'folder', name: 'Bot', path: '/home/bot', branch: null, hostId: null },
  { id: 'folder:shared', kind: 'folder', name: 'Shared', path: '/home/shared', branch: null, hostId: 'local' },
  { id: 'wt-ssh', kind: 'worktree', name: 'Remote', path: '/work/a', branch: 'feat/a', hostId: 'ssh:box' }
]
const TERMINALS: Record<string, { id: string }[]> = {
  'wt-a': [{ id: 'term_shell' }, { id: 'term_agent' }],
  'wt-a2': [{ id: 'term_other' }],
  'folder:shared': [{ id: 'term_shared' }]
}

function workspaceHost(overrides: Record<string, (params: Params) => unknown> = {}) {
  return stubHost({
    'workspace.list': () => ({ truncated: false, workspaces: WORKSPACES }),
    'project.list': () => ({ truncated: false, projects: [] }),
    'terminal.list': ({ workspaceId }) => ({ truncated: false, terminals: TERMINALS[workspaceId!] ?? [] }),
    'agents.list': ({ workspaceId }) => ({
      agents:
        workspaceId === 'wt-a'
          ? [
              { terminalId: 'term_agent', agent: 'claude', state: 'working' },
              { terminalId: null, agent: 'claude' }
            ]
          : []
    }),
    ...overrides
  })
}

const ref = (fields: Partial<{ id: string | null; branch: string; displayName: string; terminalIds: string[] }>) => ({
  id: null,
  branch: '',
  displayName: '',
  terminalIds: [],
  ...fields
})

test('a workspace is found by its id, and a bot folder without a terminal has no folder to read', async () => {
  const orca = orcaWorkspaces(workspaceHost().host, noWait)
  assert.equal(await orca.resolveWorkspaceDir(ref({ id: 'wt-a', branch: 'feat/a' })), '/work/a')
  assert.equal(await orca.resolveWorkspaceDir(ref({ id: 'folder:bot' })), null)
  assert.equal(
    await orca.resolveWorkspaceDir(ref({ id: 'folder:shared', terminalIds: ['term_shared'] })),
    '/home/shared'
  )
})

test('a workspace whose id the list does not know is found by its terminals, then by its branch and name', async () => {
  const orca = orcaWorkspaces(workspaceHost().host, noWait)
  // two worktrees on one branch: the terminal tells them apart, whatever the name says
  const onBranch = { id: 'unknown', branch: 'feat/a', displayName: 'Feature' }
  assert.equal(await orca.resolveWorkspaceDir(ref({ ...onBranch, terminalIds: ['term_other'] })), '/work/a2')
  assert.equal(await orca.resolveWorkspaceDir(ref(onBranch)), '/work/a')
  assert.equal(await orca.resolveWorkspaceDir(ref({ branch: 'refs/heads/feat/a', displayName: 'Other' })), '/work/a2')
  // a branch two worktrees share, with no name to pick one, finds none
  assert.equal(await orca.resolveWorkspaceDir(ref({ branch: 'feat/a', displayName: 'Nope' })), null)
  assert.equal(await orca.resolveWorkspaceDir(ref({ branch: 'main', displayName: 'Nope' })), '/work/repo')
  // a folder has no branch: only its terminals find it
  assert.equal(await orca.resolveWorkspaceDir(ref({ terminalIds: ['term_shared'] })), '/home/shared')
  assert.equal(await orca.resolveWorkspaceDir(ref({ terminalIds: ['term_gone'] })), null)
})

test('a workspace missing from the list reads it again at most once in a short while', async () => {
  const { host, calls } = workspaceHost()
  const orca = orcaWorkspaces(host, noWait)
  for (let i = 0; i < 4; i++) await orca.resolveWorkspaceDir(ref({ id: 'on-another-host' }))
  assert.equal(calls.filter((call) => call.method === 'workspace.list').length, 2)
})

test('worktrees on this machine, with their short branch names', async () => {
  const orca = orcaWorkspaces(workspaceHost().host, noWait)
  const trees = await orca.worktrees()
  assert.deepEqual(
    trees.map((tree) => [tree.id, tree.branch]),
    [
      ['wt-a', 'feat/a'],
      ['wt-a2', 'feat/a'],
      ['wt-main', 'main']
    ]
  )
})

test('the terminals of a folder are found however its path is spelled', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'orca-gw-terminals-')))
  const { host } = workspaceHost({
    'workspace.list': () => ({ truncated: false, workspaces: [{ ...WORKSPACES[0], path: dir }, WORKSPACES[1]] })
  })
  const orca = orcaWorkspaces(host, noWait)
  for (const spelled of [dir, ...spellings(dir)])
    assert.deepEqual(
      (await orca.terminalsIn(spelled)).map((row) => row.handle),
      ['term_shell', 'term_agent'],
      spelled
    )
  assert.deepEqual(await orca.terminalsIn(`${dir}-other`), [])
})

test('the terminals of a folder, with the agent each runs, survive a workspace that is gone', async () => {
  const orca = orcaWorkspaces(workspaceHost().host, noWait)
  assert.deepEqual(await orca.terminalsIn('/work/a', true), [
    { handle: 'term_shell', agentIdentity: null },
    { handle: 'term_agent', agentIdentity: 'claude', running: { workspaceId: 'wt-a', state: 'working' } }
  ])
  const gone = workspaceHost({
    'agents.list': () => {
      throw hostError('invalid_params', 'no workspace has this id')
    },
    'terminal.list': ({ workspaceId }) => {
      if (workspaceId === 'wt-a') throw hostError('action_failed', 'gone')
      return { truncated: false, terminals: TERMINALS[workspaceId!] ?? [] }
    }
  })
  const survived = orcaWorkspaces(gone.host, noWait)
  assert.deepEqual(await survived.terminalsIn('/work/a', true), [])
  assert.deepEqual(await survived.terminalsIn('/home/shared', true), [{ handle: 'term_shared', agentIdentity: null }])
})

test('a terminal is read a screen at a time, not its whole scrollback', async () => {
  const { host, calls } = workspaceHost({ 'terminal.read': () => ({ lines: ['a', 'b'], truncated: false }) })
  assert.equal(await orcaWorkspaces(host, noWait).screenOf('term_agent'), 'a\nb')
  const [read] = calls.filter((call) => call.method === 'terminal.read')
  assert.ok(read && read.params.maxLines !== undefined && read.params.maxLines <= 120)
})

test('a terminal just opened is focused once it mounts, and a lost focus race says so', async () => {
  let refusals = 2
  const { host, calls } = workspaceHost({
    'terminal.create': () => ({ terminalId: 'term_new' }),
    'terminal.focus': () => {
      if (refusals-- > 0) throw hostError('action_failed', 'no live terminal has this id')
      return { focused: true }
    }
  })
  const orca = orcaWorkspaces(host, noWait)
  const bare = { id: 'wt-main', path: '/work/repo', branch: 'main', displayName: 'main', repoId: 'p1' }
  assert.deepEqual(await orca.revealWorktree(bare, 'PR #1'), { opened: true })
  assert.equal(calls.filter((call) => call.method === 'terminal.focus').length, 3)

  const lost = workspaceHost({ 'terminal.focus': () => ({ focused: false }) })
  const tree = { id: 'wt-a', path: '/work/a', branch: 'feat/a', displayName: 'Feature', repoId: null }
  assert.deepEqual(await orcaWorkspaces(lost.host, noWait).revealWorktree(tree, 'PR #1'), { opened: false })
})

test('a closed terminal is reported at once, without waiting for it to mount', async () => {
  const { host, calls } = workspaceHost({
    'terminal.focus': () => {
      throw hostError('action_failed', 'no live terminal has this id')
    }
  })
  await assert.rejects(orcaWorkspaces(host, noWait).showTerminal('term_gone'), /This terminal is closed/)
  assert.equal(calls.filter((call) => call.method === 'terminal.focus').length, 1)
})

test('the main checkout is told apart from a worktree whatever the spelling of its path', async () => {
  const root = await samePath(await mkdtemp(join(tmpdir(), 'orca-gh-main-')))
  const repo = join(root, 'repo')
  const tree = join(root, 'tree')
  await mkdir(repo)
  await mkdir(tree)
  await symlink(repo, join(root, 'link'))
  const host = (projectPath: string, treePath: string, projectId = 'p1') =>
    stubHost({
      'workspace.list': () => ({
        truncated: false,
        workspaces: [
          { id: 'main', kind: 'worktree', name: 'main', path: repo, branch: 'main', projectId, hostId: 'local' },
          { id: 'feat', kind: 'worktree', name: 'feat', path: treePath, branch: 'feat', projectId, hostId: 'local' }
        ]
      }),
      'project.list': () => ({
        truncated: false,
        projects: [{ id: 'p1', path: projectPath, kind: 'git', hostId: 'local' }]
      })
    }).host

  for (const projectPath of [repo, `${repo}/`, join(root, 'link')]) {
    const orca = orcaWorkspaces(host(projectPath, tree), noWait)
    assert.equal(await orca.isMainCheckout(repo), true, projectPath)
    assert.equal(await orca.isMainCheckout(tree), false, projectPath)
  }
  // a worktree whose project Orca does not list cannot be told apart, so it is kept as a main checkout
  assert.equal(await orcaWorkspaces(host(repo, tree, 'p-unknown'), noWait).isMainCheckout(tree), true)
})

test("a bot's projects come from its home's bot.json, in the order it links them", async () => {
  const projects = [
    { id: 'p-crm', kind: 'git', path: '/work/crm', hostId: null },
    { id: 'p-docs', kind: 'git', path: '/work/docs', hostId: 'local' },
    { id: 'p-folder', kind: 'folder', path: '/work/notes', hostId: null }
  ]
  const host = workspaceHost({ 'project.list': () => ({ truncated: false, projects }) }).host
  const files: Record<string, string> = {
    [join('/home/bot', 'bot.json')]: JSON.stringify({ skillProjects: ['p-docs', 'p-gone', 'p-folder', 'p-crm'] })
  }
  const read = async (path: string) => {
    if (!(path in files)) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    return files[path]!
  }
  const orca = orcaWorkspaces(host, noWait, read)
  const ids = async (workspace: Parameters<typeof orca.botProjects>[0]) =>
    (await orca.botProjects(workspace)).map((project) => project.id)
  // a project Orca no longer has, or one that is no repository, is left out
  assert.deepEqual(await ids(ref({ id: 'folder:bot' })), ['p-docs', 'p-crm'])
  // a worktree, a folder with a terminal or one without bot.json is no bot's home
  assert.deepEqual(await ids(ref({ id: 'wt-a', branch: 'feat/a' })), [])
  assert.deepEqual(await ids(ref({ id: 'folder:shared', terminalIds: ['term_shared'] })), [])
  assert.deepEqual(await ids(ref({ id: 'folder:shared' })), [])
})

test('a bot.json that links nothing, or cannot be read, links no project', () => {
  assert.deepEqual(linkedProjectIds('{"skillProjects":["a",2,"b"]}'), ['a', 'b'])
  assert.deepEqual(linkedProjectIds('{"skillProjects":"a"}'), [])
  assert.deepEqual(linkedProjectIds('{}'), [])
  assert.deepEqual(linkedProjectIds('not json'), [])
})

test("the Changes tab may show every worktree of the focused one's project, or of a bot's projects, and nothing else", async () => {
  const workspacesRows = [
    {
      id: 'crm-main',
      kind: 'worktree',
      name: 'CRM',
      path: '/work/crm',
      branch: 'main',
      projectId: 'p-crm',
      hostId: 'local'
    },
    {
      id: 'crm-a',
      kind: 'worktree',
      name: 'Fix inbox',
      path: '/work/crm/a',
      branch: 'refs/heads/fix',
      projectId: 'p-crm',
      hostId: 'local'
    },
    {
      id: 'docs',
      kind: 'worktree',
      name: 'Docs',
      path: '/work/docs',
      branch: 'main',
      projectId: 'p-docs',
      hostId: 'local'
    },
    { id: 'folder:bot', kind: 'folder', name: 'Bot', path: '/home/bot', branch: null, hostId: null }
  ]
  const projects = [
    { id: 'p-crm', name: 'crm', kind: 'git', path: '/work/crm', hostId: 'local' },
    { id: 'p-docs', name: 'docs', kind: 'git', path: '/work/docs', hostId: 'local' }
  ]
  const host = workspaceHost({
    'workspace.list': () => ({ truncated: false, workspaces: workspacesRows }),
    'project.list': () => ({ truncated: false, projects })
  }).host
  const read = async () => JSON.stringify({ skillProjects: ['p-crm'] })
  const orca = orcaWorkspaces(host, noWait, read)

  const worktree = ref({ id: 'crm-a', branch: 'fix', terminalIds: ['t1'] })
  const fromTree = await orca.changeCandidates(worktree)
  assert.deepEqual(
    fromTree.candidates.map((each) => [each.name, each.project, each.focused, each.main]),
    [
      ['Fix inbox', 'crm', true, false],
      ['CRM', 'crm', false, true]
    ]
  )
  assert.equal(fromTree.fallback, '/work/crm/a')

  const bot = ref({ id: 'folder:bot' })
  const fromBot = await orca.changeCandidates(bot)
  assert.deepEqual(fromBot.candidates.map((each) => each.name).sort(), ['CRM', 'Fix inbox'])
  assert.equal(fromBot.fallback, '/work/crm')
  assert.equal((await orca.changesDir(bot, null))?.dir, '/work/crm')
  assert.equal((await orca.changesDir(bot, '/work/crm/a'))?.name, 'Fix inbox')
  // another project's folder, or any other path, is refused
  await assert.rejects(orca.changesDir(bot, '/work/docs'), /not one of this project/)
  await assert.rejects(orca.changesDir(bot, '/etc'), /not one of this project/)
})

test("in a bot's home the Changes tab also shows its workers' worktrees, on any project, and names the worker", async () => {
  const rows = [
    {
      id: 'crm-main',
      kind: 'worktree',
      name: 'CRM',
      path: '/work/crm',
      branch: 'main',
      projectId: 'p-crm',
      hostId: 'local'
    },
    {
      id: 'orca-w',
      kind: 'worktree',
      name: 'Contribute',
      path: '/work/orca/w',
      branch: 'feat/x',
      projectId: 'p-orca',
      hostId: 'local'
    },
    {
      id: 'orca-other',
      kind: 'worktree',
      name: 'Other',
      path: '/work/orca/o',
      branch: 'feat/o',
      projectId: 'p-orca',
      hostId: 'local'
    },
    { id: 'folder:bot', kind: 'folder', name: 'CRM bot', path: '/home/bot', branch: null, hostId: null }
  ]
  const projects = [
    { id: 'p-crm', name: 'crm', kind: 'git', path: '/work/crm', hostId: 'local' },
    { id: 'p-orca', name: 'orca', kind: 'git', path: '/work/orca', hostId: 'local' }
  ]
  const host = workspaceHost({
    'workspace.list': () => ({ truncated: false, workspaces: rows }),
    'project.list': () => ({ truncated: false, projects })
  }).host
  const read = async () => JSON.stringify({ id: 'bot-1', name: 'CRM', skillProjects: ['p-crm'] })
  const orca = orcaWorkspaces(host, noWait, read)
  const bot = ref({ id: 'folder:bot' })
  const worker = { name: 'Contribute', state: 'completed', chat: 'Plugin chat', server: null }
  const workers = new Map([['/work/orca/w', worker]])

  const { candidates } = await orca.changeCandidates(bot, workers)
  assert.deepEqual(candidates.map((each) => [each.name, each.project, each.worker?.chat ?? null]).sort(), [
    ['CRM', 'crm', null],
    ['Contribute', 'orca', 'Plugin chat']
  ])
  assert.equal((await orca.changesDir(bot, '/work/orca/w', workers))?.worker?.state, 'completed')
  // a worktree of that project no worker of the bot works in stays out
  await assert.rejects(orca.changesDir(bot, '/work/orca/o', workers), /not one of this project/)
  // without the work list, the worker's worktree is no candidate
  await assert.rejects(orca.changesDir(bot, '/work/orca/w'), /not one of this project/)

  assert.deepEqual(await orca.botHome(bot), {
    id: 'bot-1',
    name: 'CRM',
    projects: ['p-crm'],
    workspaceId: 'folder:bot'
  })
  assert.deepEqual(
    (await orca.botHomes()).map((home) => home.id),
    ['bot-1']
  )
  assert.equal(await orca.botHome(ref({ id: 'orca-w', branch: 'feat/x', terminalIds: ['t'] })), null)
})

test('a repository Orca registered as a folder is read without a terminal, and a folder without one is not', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'orca-gw-folder-')))
  const init = (dir: string) => execFileSync('git', ['init', '-q', '-b', 'main', dir])
  const repo = join(root, 'ads')
  const bot = join(root, 'bot')
  const plain = join(root, 'plain')
  const broken = join(root, 'broken')
  const inside = join(repo, 'inside')
  init(repo)
  init(bot)
  await writeFile(join(bot, 'bot.json'), JSON.stringify({ id: 'bot-1', name: 'Bot' }))
  for (const dir of [plain, broken, inside]) await mkdir(dir)
  await mkdir(join(broken, '.git'))
  const row = (id: string, path: string, projectId: string | null = null) => ({
    id,
    kind: 'folder',
    name: id,
    path,
    branch: null,
    projectId,
    hostId: 'local'
  })
  const { host } = workspaceHost({
    'workspace.list': () => ({
      truncated: false,
      workspaces: [
        row('p-ads::ads', repo, 'p-ads'),
        // a second workspace on the same folder
        row('p-ads::ads::workspace:2', repo, 'p-ads'),
        row('folder:bot', bot),
        row('folder:plain', plain),
        row('folder:broken', broken),
        row('folder:inside', inside)
      ]
    }),
    'project.list': () => ({
      truncated: false,
      projects: [{ id: 'p-ads', name: 'Ads', kind: 'folder', path: repo, hostId: 'local' }]
    })
  })
  const orca = orcaWorkspaces(host, noWait)
  for (const id of ['p-ads::ads', 'p-ads::ads::workspace:2']) {
    assert.equal(await orca.resolveWorkspaceDir(ref({ id })), repo, id)
    const { candidates, fallback } = await orca.changeCandidates(ref({ id }))
    assert.deepEqual(
      candidates.map((each) => [each.dir, each.project, each.focused, each.main]),
      [[repo, 'Ads', true, true]]
    )
    assert.equal(fallback, repo)
    // the path names both workspaces, so Orca's CLI is given the focused one's id
    assert.equal(await orca.selectorOf(ref({ id }), repo), `id:${id}`)
    assert.equal(await orca.selectorOf(ref({ id }), plain), `path:${plain}`)
  }
  // it is the repository's own checkout: never offered for removal
  assert.equal(await orca.isMainCheckout(repo), true)
  // a bot's home, a folder without Git, one whose .git is none and one inside another checkout have nothing to show
  for (const id of ['folder:bot', 'folder:plain', 'folder:broken', 'folder:inside']) {
    assert.equal(await orca.resolveWorkspaceDir(ref({ id })), null, id)
    assert.equal(await orca.changesPlace(ref({ id }), null), null, id)
  }
})
