import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { assert, test } from 'orca/testing'
import { t } from '../i18n.ts'
import { branchOverview } from './branches.ts'
import {
  type Activity,
  activityIn,
  checkRemoval,
  mainBranch,
  parseWorktrees,
  removeMerged,
  sortIgnored,
  type Surroundings
} from './cleanup.ts'
import { foldsCase, spellings } from '../test/spellings.ts'
import { inTurn } from './changes.ts'
import { run } from './exec.ts'
import { removalArgs } from './workspace.ts'

/** A throwaway repository with one merged branch in a worktree of its own, beside the main checkout. */
async function merged() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'orca-gw-clean-')))
  const main = join(root, 'crm')
  const dir = join(root, 'siren')
  await mkdir(main)
  const git = (at: string, ...args: string[]) => run('git', ['-C', at, ...args]).then((out) => out.trim())
  const write = async (path: string, text = 'x\n') => {
    await mkdir(dirname(join(dir, path)), { recursive: true })
    await writeFile(join(dir, path), text)
  }
  await git(main, 'init', '-q', '-b', 'main')
  for (const [key, value] of [
    ['user.name', 'Test'],
    ['user.email', 'test@example.com'],
    ['core.autocrlf', 'false']
  ])
    await git(main, 'config', key!, value!)
  await writeFile(join(main, '.gitignore'), 'node_modules\ndist/\nbuild/*.local\n.env*\n*.sqlite\nnotes/\ncoverage/\n')
  await writeFile(join(main, 'a.txt'), 'a\n')
  await mkdir(join(main, 'build'))
  await writeFile(join(main, 'build', 'make.ts'), 'source\n')
  await git(main, 'add', '.')
  await git(main, 'commit', '-q', '-m', 'first')
  await git(main, 'worktree', 'add', '-q', '-b', 'feat/done', dir)
  await write('b.txt')
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-q', '-m', 'done')
  await git(main, 'merge', '-q', '--ff-only', 'feat/done')
  let activity: Activity = 'idle'
  const around: Surroundings = { shown: [main], workspaces: [main, dir], activity: async () => activity }
  const wanted = { branch: 'feat/done', dir }
  // stands in for Orca: Git's own removal, unforced, on this throwaway repository
  const removed: string[] = []
  const remove = async (each: string) => {
    removed.push(each)
    await git(main, 'worktree', 'remove', each)
  }
  /** Refused for this reason alone, by the question and by the removal itself, with the folder as it was. */
  const refused = async (reason: string, now: Surroundings = around, asked = wanted) => {
    const before = await listing(dir)
    assert.deepEqual((await checkRemoval(main, asked, now)).blockers, [reason])
    await assert.rejects(removeMerged(main, asked, now, remove), (error) => (error as Error).message.endsWith(reason))
    assert.deepEqual([removed, await listing(dir)], [[], before])
  }
  const set = (next: Activity) => (activity = next)
  return { root, main, dir, git, write, around, wanted, remove, removed, refused, set }
}

async function listing(dir: string): Promise<string[]> {
  const names = await readdir(dir, { recursive: true })
  return Promise.all(
    names.sort().map(async (name) => `${name}: ${await readFile(join(dir, name), 'utf8').catch(() => '/')}`)
  )
}

test('a merged, clean and idle worktree goes, with what can be made again, and its branch and commits stay', async () => {
  const { main, dir, git, write, around, wanted, remove, removed } = await merged()
  await write('node_modules/x/index.js')
  await write('packages/web/node_modules/y/.env.example')
  await write('dist/app.js')
  await write('dist/LICENSE.txt')
  const check = await checkRemoval(main, wanted, around)
  assert.deepEqual(check, { blockers: [], extras: ['dist', 'node_modules', 'packages/web/node_modules'], main: 'main' })
  // looking removed nothing
  assert.ok(existsSync(join(dir, 'b.txt')))
  assert.equal(await removeMerged(main, wanted, around, remove), t('clean.done', dir, 'feat/done'))
  assert.deepEqual([removed, existsSync(dir)], [[dir], false])
  assert.equal(await git(main, 'rev-parse', 'feat/done'), await git(main, 'rev-parse', 'main'))
})

test('never the main checkout, the worktree in view, one that is locked, or one that is not what was asked', async () => {
  const { main, dir, git, around, refused } = await merged()
  await refused(t('clean.isMain'), { ...around, shown: [dir] }, { branch: 'main', dir: main })
  await refused(t('clean.isShown'), { ...around, shown: [main, dir] })
  await refused(t('clean.isShown'), { ...around, shown: [join(dir, 'build')] })
  await refused(t('clean.gone', dir, 'feat/other'), around, { branch: 'feat/other', dir })
  const elsewhere = join(main, '..')
  await refused(t('clean.gone', elsewhere, 'feat/done'), around, { branch: 'feat/done', dir: elsewhere })
  await git(main, 'worktree', 'lock', '--reason', 'on a stick', dir)
  await refused(t('clean.locked', 'on a stick'))
})

test('nothing uncommitted is lost: edits, staged and new files, and edits Git was told not to see', async () => {
  const { dir, git, write, refused } = await merged()
  await write('a.txt', 'edited\n')
  await refused(t('clean.changed', 'a.txt'))
  await git(dir, 'add', 'a.txt')
  await refused(t('clean.changed', 'a.txt'))
  await git(dir, 'reset', '-q', '--hard')
  await write('new/idea.txt')
  // also when the repository is set to hide untracked files
  await git(dir, 'config', 'status.showUntrackedFiles', 'no')
  await refused(t('clean.changed', 'new/idea.txt'))
  await git(dir, 'clean', '-fdq')
  await git(dir, 'update-index', '--assume-unchanged', 'a.txt')
  await write('a.txt', 'a hidden edit\n')
  assert.equal(await git(dir, 'status', '--porcelain'), '')
  await refused(t('clean.unseen', 'a.txt'))
  await git(dir, 'update-index', '--no-assume-unchanged', 'a.txt')
  await git(dir, 'update-index', '--skip-worktree', 'a.txt')
  await refused(t('clean.unseen', 'a.txt'))
})

test('no commit is lost: each must be in the main branch, here or as last fetched, and that must be known', async () => {
  const { main, dir, git, write, around, wanted, refused } = await merged()
  await write('more.txt')
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-q', '-m', 'one more')
  await refused(t('clean.commits', 1, 'main'))
  // merged on GitHub and fetched, with the local main still behind: the commits are kept there
  await git(main, 'update-ref', 'refs/remotes/origin/main', 'feat/done')
  assert.deepEqual((await checkRemoval(main, wanted, around)).blockers, [])
  // merged into another branch only is not merged
  await git(main, 'update-ref', '-d', 'refs/remotes/origin/main')
  await git(main, 'branch', 'develop', 'feat/done')
  await refused(t('clean.commits', 1, 'main'))
  await git(main, 'update-ref', 'refs/remotes/origin/trunk', 'feat/done')
  await git(main, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')
  assert.equal((await mainBranch(main))?.name, 'trunk')
  await git(main, 'symbolic-ref', '-d', 'refs/remotes/origin/HEAD')
  await git(main, 'branch', '-m', 'main', 'work')
  await refused(t('clean.noMain'))
})

test('not while something is under way or someone is there, nor when that cannot be known', async () => {
  const { dir, git, refused, set } = await merged()
  const gitDir = await git(dir, 'rev-parse', '--absolute-git-dir')
  for (const name of ['MERGE_HEAD', 'rebase-merge', 'index.lock']) {
    await writeFile(join(gitDir, name), '')
    await refused(t('clean.underWay'))
    await rm(join(gitDir, name))
  }
  set('active')
  await refused(t('clean.active'))
  set('unknown')
  await refused(t('clean.unknown'))
})

test('no file Git ignores is lost unless a tool made it: settings, databases and notes stop it by name', async () => {
  const { main, dir, write, around, wanted, refused } = await merged()
  await write('node_modules/x/index.js')
  for (const path of [
    '.env',
    'data/app.sqlite',
    'notes/plan.md',
    'build/me.local',
    'dist/.env.production',
    'coverage/why.md'
  ]) {
    await write(path)
    await refused(t('clean.ignored', path))
    await rm(join(dir, path))
  }
  assert.deepEqual((await checkRemoval(main, wanted, around)).blockers, [])
})

test('a folder is remade only by its well-known name, with nothing committed in it and nothing personal', () => {
  const sorted = (ignored: string[], tracked: string[] = [], foldsCase = false) =>
    sortIgnored(ignored, tracked, foldsCase)
  assert.deepEqual(sorted(['node_modules/a/b.js', 'node_modules/.env', 'x/__pycache__/a.pyc', 'target/app.jar']), {
    lost: [],
    remade: ['node_modules', 'target', 'x/__pycache__']
  })
  // a build folder that is also a source folder, a lookalike name, and a file named like a folder
  assert.deepEqual(sorted(['build/me.local', 'my-dist/a.js', 'dist', 'cache/a'], ['build/make.ts']), {
    lost: ['build/me.local', 'my-dist/a.js', 'dist', 'cache/a'],
    remade: []
  })
  // one folder on Windows and macOS, two on Linux
  const cased = (foldsCase: boolean) => sorted(['x/build/temp.out'], ['X/Build/make.ts'], foldsCase)
  assert.deepEqual(cased(true), { lost: ['x/build/temp.out'], remade: [] })
  assert.deepEqual(cased(false), { lost: [], remade: ['x/build'] })
  // a repository inside is named as a folder
  assert.deepEqual(sorted(['node_modules/', 'node_modules/fork/']).lost, ['node_modules/', 'node_modules/fork/'])
  assert.deepEqual(sorted(['dist/data.db', 'dist/server.pem', 'dist/third-party-licenses.txt']), {
    lost: ['dist/data.db', 'dist/server.pem'],
    remade: ['dist']
  })
})

test('a source folder is one whatever the case Git has for it, where the disk does not tell', async () => {
  const { main, dir, git, write, around } = await merged()
  if (!foldsCase(dir)) return
  // committed as Target, and target on disk, as after a rename Git did not see
  await write('Target/make.ts')
  await writeFile(join(dir, '.gitignore'), '*.out\n')
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-q', '-m', 'source')
  await git(main, 'merge', '-q', '--ff-only', 'feat/done')
  await rename(join(dir, 'Target'), join(dir, 'target'))
  await write('target/mine.out')
  const { blockers } = await checkRemoval(main, { branch: 'feat/done', dir }, around)
  assert.deepEqual(blockers, [t('clean.ignored', 'target/mine.out')])
})

test('nothing inside it, or reached from it, belongs to someone else', async () => {
  const { root, main, dir, git, write, around, refused } = await merged()
  // a worktree of the same repository, one of Orca's other folders, and a repository hidden among dependencies
  await git(main, 'worktree', 'add', '-q', '-b', 'inner', join(dir, 'node_modules', 'inner'))
  const reasons = (await checkRemoval(main, { branch: 'feat/done', dir }, around)).blockers
  assert.ok(reasons.includes(t('clean.nested', 'node_modules/inner')), reasons.join(' '))
  await git(main, 'worktree', 'remove', '--force', join(dir, 'node_modules', 'inner'))
  await write('node_modules/x.js')
  await refused(t('clean.nested', 'node_modules/desk'), {
    ...around,
    workspaces: [main, join(dir, 'node_modules', 'desk')]
  })
  // node_modules linked to another folder, as people share it between worktrees
  const shared = join(root, 'shared')
  await mkdir(shared)
  await writeFile(join(shared, 'keep.js'), 'keep\n')
  await mkdir(join(dir, 'node_modules', 'pkg'))
  await symlink(join(dir, 'node_modules', 'pkg'), join(dir, 'node_modules', 'own-link'), 'junction')
  assert.deepEqual((await checkRemoval(main, { branch: 'feat/done', dir }, around)).blockers, [])
  await symlink(shared, join(dir, 'node_modules', 'shared'), 'junction')
  await refused(t('clean.links', 'node_modules/shared'))
  assert.equal(await readFile(join(shared, 'keep.js'), 'utf8'), 'keep\n')
})

if (process.platform === 'win32')
  test('a program or terminal that Orca does not know of stops it before anything is deleted', async () => {
    const { dir, refused } = await merged()
    const standing = spawn('powershell', ['-NoProfile', '-Command', 'Write-Output here; Start-Sleep 60'], { cwd: dir })
    await new Promise((resolve) => standing.stdout.once('data', resolve))
    try {
      await refused(t('clean.held'))
    } finally {
      standing.kill()
      await new Promise((resolve) => standing.once('exit', resolve))
    }
  })

test('what changes between the question and the click is found at the click', async () => {
  const { main, dir, write, around, wanted, remove, removed } = await merged()
  assert.deepEqual((await checkRemoval(main, wanted, around)).blockers, [])
  await write('.env', 'SECRET=1\n')
  await assert.rejects(removeMerged(main, wanted, around, remove), /\.env/)
  assert.deepEqual([removed, await readFile(join(dir, '.env'), 'utf8')], [[], 'SECRET=1\n'])
})

test('a removal that fails or leaves the folder is never called done, and Orca is never asked to force', async () => {
  const { main, around, wanted, dir } = await merged()
  const failing = async () => {
    throw new Error('archive hook failed')
  }
  await assert.rejects(removeMerged(main, wanted, around, failing), /archive hook failed/)
  await assert.rejects(
    removeMerged(main, wanted, around, async () => undefined),
    /still there/
  )
  assert.ok(existsSync(join(dir, 'b.txt')))
  assert.deepEqual(removalArgs('/w/a', 'keep'), ['worktree', 'rm', '--worktree', 'path:/w/a', '--run-hooks'])
  assert.ok(!removalArgs('/w/a', 'delete').includes('--force'))
})

test('a folder is idle only on a full answer of Orca: no terminal, no agent at work, nothing left out', async () => {
  const dir = '/w/a'
  const idle = { state: 'inactive', unread: false, terminalCount: 0, lastActivityAt: null }
  type Parts = { rows?: unknown[]; terminals?: unknown; agents?: unknown }
  const row = (status: unknown, extra = {}) => ({
    id: 'a',
    kind: 'worktree',
    name: 'a',
    path: dir,
    branch: 'x',
    hostId: 'local',
    ...(status ? { status } : {}),
    ...extra
  })
  const ask = ({
    rows = [row(idle)],
    terminals = { terminals: [], truncated: false },
    agents = { agents: [] }
  }: Parts) =>
    activityIn(
      {
        call: async (method: string) => {
          const answer =
            method === 'workspace.list' ? { workspaces: rows } : method === 'terminal.list' ? terminals : agents
          if (answer === null) throw new Error('not now')
          return answer
        }
      } as unknown as Parameters<typeof activityIn>[0],
      dir
    )
  assert.equal(await ask({}), 'idle')
  assert.equal(await ask({ agents: { agents: [{ terminalId: null, state: 'done' }] } }), 'idle')
  for (const state of ['working', 'permission', 'active', 'something new'])
    assert.equal(await ask({ rows: [row({ ...idle, state })] }), 'active', state)
  assert.equal(await ask({ rows: [row({ ...idle, terminalCount: 1 })] }), 'active')
  assert.equal(await ask({ terminals: { terminals: [{ id: 't' }], truncated: false } }), 'active')
  assert.equal(await ask({ agents: { agents: [{ terminalId: null, state: 'working' }] } }), 'active')
  // a second workspace in the same folder counts as much
  assert.equal(await ask({ rows: [row(idle), row({ ...idle, terminalCount: 2 }, { id: 'b' })] }), 'active')
  for (const parts of [
    { rows: [] },
    { rows: [row(null)] },
    { rows: [row(idle, { hostId: 'ssh:box' })] },
    { terminals: null },
    { agents: null }
  ])
    assert.equal(await ask(parts as Parts), 'unknown')
})

test('the merged branches name those with a worktree, never the main checkout', async () => {
  const { main, dir, git } = await merged()
  await git(main, 'branch', 'feat/no-worktree')
  const lookups = { ownerOf: async () => null, nameOf: async () => 'siren' }
  const overview = await branchOverview(main, lookups)
  assert.equal(overview.merged, 2)
  assert.deepEqual(
    overview.mergedWorktrees.map((each) => [each.branch, each.name]),
    [['feat/done', 'siren']]
  )
  // seen from the worktree itself, main has nothing more either, and is not offered
  assert.deepEqual((await branchOverview(dir, lookups)).mergedWorktrees, [])
  assert.deepEqual(
    parseWorktrees(
      'worktree /a\0HEAD x\0branch refs/heads/main\0\0worktree /b c\0HEAD y\0detached\0locked\0prunable gone\0\0'
    ),
    [
      { dir: '/a', branch: 'main', locked: null, prunable: false },
      { dir: '/b c', branch: null, locked: '', prunable: true }
    ]
  )
})

test('a removal waits for a write under way in that folder, and holds back the next, however each spells it', async () => {
  for (const pick of [0, 1, 2, 3]) {
    const { main, dir, write, around, remove } = await merged()
    const spelled = spellings(dir)[pick]
    if (!spelled) break
    const order: string[] = []
    let finish = () => {}
    const writing = inTurn(dir, async () => {
      await new Promise<void>((resolve) => (finish = resolve))
      await write('late.txt')
      order.push('written')
    })
    const removal = removeMerged(main, { branch: 'feat/done', dir: spelled }, around, remove).then(
      () => order.push('removed'),
      (error: Error) => order.push(error.message.includes('late.txt') ? 'refused' : error.message)
    )
    const after = inTurn(dir, async () => order.push('next'))
    // long enough for a removal that does not wait to be through
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    assert.deepEqual(order, [], spelled)
    finish()
    await Promise.all([writing, removal, after])
    assert.deepEqual(order, ['written', 'refused', 'next'], spelled)
    assert.ok(existsSync(join(dir, 'late.txt')))
  }
})

test('someone in the folder is seen however Orca and Git spell it', async () => {
  const { dir } = await merged()
  for (const path of [dir, ...spellings(dir)]) {
    const status = { state: 'inactive', unread: false, terminalCount: 1, lastActivityAt: null }
    const host = {
      call: async () => ({
        workspaces: [{ id: 'a', kind: 'worktree', name: 'a', path, branch: 'x', hostId: 'local', status }]
      })
    } as unknown as Parameters<typeof activityIn>[0]
    for (const asked of [dir, ...spellings(dir)])
      assert.equal(await activityIn(host, asked), 'active', `${path} ${asked}`)
  }
})
