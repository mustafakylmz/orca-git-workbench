import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import {
  describeUntracked,
  diffOf,
  lineCounts,
  listBranches,
  listStashes,
  parseBranches,
  parseStashes,
  parseStatus,
  readStatus,
  runChangeAction,
  switchBranch,
  switchRefusal,
  undoCommit,
  withWriteTimes,
  workingTree
} from './changes.ts'
import { explainGit, gitReason, run } from './exec.ts'
import { t } from '../i18n.ts'

const record = (...fields: string[]) => fields.join('\0') + '\0'

test('status groups each file as Source Control does, a staged-then-edited file in both groups', () => {
  const out = record(
    '# branch.oid 0123456789abcdef0123456789abcdef01234567',
    '# branch.head feat/x',
    '# branch.upstream origin/feat/x',
    '# branch.ab +2 -1',
    '1 MM N... 100644 100644 100644 aaa bbb src/both edited.ts',
    '1 .D N... 100644 100644 000000 aaa aaa gone.ts',
    '2 R. N... 100644 100644 100644 aaa aaa R100 new name.ts',
    'old name.ts',
    'u UU N... 100644 100644 100644 100644 a b c clash.ts',
    '? notes/new file.md'
  )
  const status = parseStatus(out)
  assert.equal(status.branch, 'feat/x')
  assert.equal(status.head, '0123456')
  assert.equal(status.upstream, 'origin/feat/x')
  assert.deepEqual([status.ahead, status.behind, status.unborn], [2, 1, false])
  assert.deepEqual(status.changes, [
    { area: 'staged', path: 'src/both edited.ts', from: null, status: 'M', split: true },
    { area: 'unstaged', path: 'src/both edited.ts', from: null, status: 'M', split: true },
    { area: 'unstaged', path: 'gone.ts', from: null, status: 'D' },
    { area: 'staged', path: 'new name.ts', from: 'old name.ts', status: 'R' },
    { area: 'conflict', path: 'clash.ts', from: null, status: 'U' },
    { area: 'untracked', path: 'notes/new file.md', from: null, status: '?' }
  ])
})

test('a detached HEAD, a new repository and too many files are told apart', () => {
  const detached = parseStatus(record('# branch.oid abcdef1234', '# branch.head (detached)'))
  assert.deepEqual([detached.branch, detached.head, detached.upstream], [null, 'abcdef1', null])
  const unborn = parseStatus(record('# branch.oid (initial)', '# branch.head main'))
  assert.deepEqual([unborn.branch, unborn.head, unborn.unborn], ['main', null, true])
  const many = parseStatus(record('? a', '? b', '? c'), 2)
  assert.deepEqual([many.changes.length, many.truncated], [2, true])
})

test("git's refusal is the line that says why, not the push's first line", () => {
  const rejected = [
    'To github.com:me/repo.git',
    ' ! [rejected]        main -> main (fetch first)',
    "error: failed to push some refs to 'github.com:me/repo.git'",
    'hint: Updates were rejected because the remote contains work that you do not'
  ].join('\n')
  assert.equal(
    gitReason(rejected),
    `${t('git.explainBehind')} (Push rejected: [rejected]        main -> main (fetch first))`
  )
  assert.equal(
    gitReason("fatal: 'nowhere' does not appear to be a git repository\nfatal: Could not read"),
    "'nowhere' does not appear to be a git repository"
  )
  assert.equal(
    gitReason('Author identity unknown\n*** Please tell me who you are.'),
    `${t('git.explainIdentity')} (Author identity unknown)`
  )
})

test("git's common refusals are said in plain words, with what to do next", () => {
  assert.equal(explainGit('fatal: Not possible to fast-forward, aborting.'), t('git.explainDiverged'))
  assert.equal(explainGit("fatal: Unable to create 'C:/work/.git/index.lock': File exists."), t('git.explainLocked'))
  assert.equal(
    explainGit('error: Your local changes to the following files would be overwritten by merge:'),
    t('git.explainLocalChanges')
  )
  assert.equal(explainGit("fatal: Authentication failed for 'https://github.com/me/repo.git/'"), t('git.explainAuth'))
  assert.equal(explainGit('git@github.com: Permission denied (publickey).'), t('git.explainAuth'))
  assert.equal(
    explainGit("fatal: unable to access 'https://github.com/me/repo.git/': Could not resolve host: github.com"),
    t('git.explainOffline')
  )
  assert.equal(explainGit('fatal: invalid reference: x'), null)
})

async function repo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-gh-changes-'))
  const git = (...args: string[]) => run('git', ['-C', dir, ...args])
  await git('init', '-q', '-b', 'main')
  await git('config', 'user.name', 'Test')
  await git('config', 'user.email', 'test@example.com')
  await git('config', 'core.autocrlf', 'false')
  await writeFile(join(dir, 'tracked.txt'), 'one\n')
  await git('add', 'tracked.txt')
  await git('commit', '-q', '-m', 'first')
  return dir
}

test('a nested worktree or repository is one row, never staged or deleted by mistake; a new folder names its files', async () => {
  const dir = await repo()
  const git = (...args: string[]) => run('git', ['-C', dir, ...args])
  // a worktree checked out inside the main checkout, as Orca's worktrees sit in a project folder
  await git('worktree', 'add', '-q', '-b', 'side', 'side')
  await mkdir(join(dir, 'other'))
  await run('git', ['-C', join(dir, 'other'), 'init', '-q'])
  await mkdir(join(dir, 'fresh', 'deep'), { recursive: true })
  await writeFile(join(dir, 'fresh', 'a.txt'), 'a\n')
  await writeFile(join(dir, 'fresh', 'deep', 'b.txt'), 'b\nb\n')
  await writeFile(join(dir, 'loose.txt'), 'loose\n')

  const changes = await describeUntracked(dir, await lineCounts(dir, (await readStatus(dir)).changes))
  const shown = changes.map((change) => [change.path, change.nested?.kind ?? null, change.folder ?? null])
  assert.deepEqual(shown, [
    ['fresh/a.txt', null, 'fresh/'],
    ['fresh/deep/b.txt', null, 'fresh/'],
    ['loose.txt', null, null],
    ['other/', 'repo', null],
    ['side/', 'worktree', null]
  ])
  assert.equal(changes.find((change) => change.path === 'side/')?.nested?.files, 1)
  assert.equal(changes.find((change) => change.path === 'fresh/deep/b.txt')?.added, 2)

  // staging or deleting a nested checkout is refused unless staging it is asked for on purpose
  await assert.rejects(runChangeAction(dir, { kind: 'stage', paths: ['side/'] }), /another Git checkout/)
  await assert.rejects(runChangeAction(dir, { kind: 'discard', paths: ['side/'] }), /never deletes/)
  assert.equal(existsSync(join(dir, 'side', 'tracked.txt')), true)

  // staged on purpose, it shows as the embedded repository it became, and unstages in one step
  await runChangeAction(dir, { kind: 'stage', paths: ['side/'], nested: true })
  const staged = await describeUntracked(dir, (await readStatus(dir)).changes)
  assert.deepEqual(
    staged.filter((change) => change.area === 'staged').map((change) => [change.path, change.nested?.kind]),
    [['side', 'worktree']]
  )
  await runChangeAction(dir, { kind: 'unstage', paths: ['side'] })
  assert.equal(
    (await readStatus(dir)).changes.some((change) => change.area === 'staged'),
    false
  )
})

test('stage, unstage, discard and commit act only on what git status lists', async () => {
  const dir = await repo()
  await writeFile(join(dir, 'tracked.txt'), 'two\n')
  await writeFile(join(dir, 'new [1].txt'), 'fresh\n')
  const areas = async () => (await readStatus(dir)).changes.map((change) => `${change.area}:${change.path}`)
  assert.deepEqual(await areas(), ['unstaged:tracked.txt', 'untracked:new [1].txt'])

  const page = (patch: string, total: number) => ({ patch, total, offset: 0, next: null })
  assert.deepEqual(await diffOf(dir, 'unstaged', 'tracked.txt'), page('@@ -1 +1 @@\n-one\n+two', 3))
  assert.deepEqual(await diffOf(dir, 'untracked', 'new [1].txt'), page('@@ -0,0 +1 @@\n+fresh', 2))
  // each change carries its lines: unstaged against the index, untracked as all added
  assert.deepEqual(
    (await lineCounts(dir, (await readStatus(dir)).changes)).map((change) => [
      change.path,
      change.added,
      change.removed
    ]),
    [
      ['tracked.txt', 1, 1],
      ['new [1].txt', 1, 0]
    ]
  )

  // a path git status does not list is refused before Git runs
  await assert.rejects(runChangeAction(dir, { kind: 'stage', paths: ['../outside.txt'] }), /no such change/)
  await assert.rejects(
    runChangeAction(dir, { kind: 'discard', paths: ['tracked.txt', 'missing.txt'] }),
    /no such change/
  )

  assert.equal(await runChangeAction(dir, { kind: 'stage', paths: ['tracked.txt', 'new [1].txt'] }), 'Staged 2 files')
  assert.deepEqual(await areas(), ['staged:new [1].txt', 'staged:tracked.txt'])
  assert.equal(await runChangeAction(dir, { kind: 'unstage', paths: ['new [1].txt'] }), 'Unstaged 1 file')
  assert.deepEqual(await areas(), ['staged:tracked.txt', 'untracked:new [1].txt'])

  // discarding the untracked file deletes it; what is staged stays
  assert.equal(await runChangeAction(dir, { kind: 'discard', paths: ['new [1].txt'] }), 'Discarded 1 file')
  assert.equal(existsSync(join(dir, 'new [1].txt')), false)
  await writeFile(join(dir, 'tracked.txt'), 'three\n')
  await runChangeAction(dir, { kind: 'discard', paths: ['tracked.txt'] })
  assert.equal(await readFile(join(dir, 'tracked.txt'), 'utf8'), 'two\n')

  await assert.rejects(runChangeAction(dir, { kind: 'commit', message: '  ' }), /commit message/)
  assert.match(await runChangeAction(dir, { kind: 'commit', message: 'second' }), /^Committed [0-9a-f]+$/)
  assert.deepEqual(await areas(), [])
  await assert.rejects(runChangeAction(dir, { kind: 'commit', message: 'empty' }), /Nothing is staged/)
})

test('a file staged and then edited again says so in both groups, until it is staged again', async () => {
  const dir = await repo()
  const git = (...args: string[]) => run('git', ['-C', dir, ...args])
  const split = async () =>
    (await readStatus(dir)).changes.filter((change) => change.split).map((change) => [change.area, change.path])
  await writeFile(join(dir, 'tracked.txt'), 'two\n')
  await writeFile(join(dir, 'fresh.txt'), 'new\n')
  await writeFile(join(dir, 'plain.txt'), 'new\n')
  await git('add', '-A')
  assert.deepEqual(await split(), [])
  await writeFile(join(dir, 'tracked.txt'), 'three\n')
  await writeFile(join(dir, 'fresh.txt'), 'newer\n')
  assert.deepEqual(await split(), [
    ['staged', 'fresh.txt'],
    ['unstaged', 'fresh.txt'],
    ['staged', 'tracked.txt'],
    ['unstaged', 'tracked.txt']
  ])
  await runChangeAction(dir, { kind: 'stage', paths: ['fresh.txt', 'tracked.txt'] })
  assert.deepEqual(await split(), [])
})

test('a changed file tells when it was last written, only when asked; a deleted one has no such time', async () => {
  const dir = await repo()
  const git = (...args: string[]) => run('git', ['-C', dir, ...args])
  for (const name of ['gone.txt', 'staged.txt']) await writeFile(join(dir, name), 'one\n')
  await git('add', '.')
  await git('commit', '-q', '-m', 'more')
  await rm(join(dir, 'gone.txt'))
  await writeFile(join(dir, 'staged.txt'), 'two\n')
  await git('add', 'staged.txt')
  await writeFile(join(dir, 'tracked.txt'), 'two\n')
  await writeFile(join(dir, 'new.txt'), 'new\n')
  await git('worktree', 'add', '-q', '-b', 'side', 'side')
  const at = Date.parse('2026-12-01T10:00:00Z')
  for (const [i, name] of ['tracked.txt', 'new.txt', 'staged.txt'].entries())
    await utimes(join(dir, name), at / 1000 + i, at / 1000 + i)
  const times = (changes: { path: string; writtenAt?: number }[]) =>
    Object.fromEntries(changes.map((change) => [change.path, change.writtenAt]))
  assert.deepEqual(times((await workingTree(dir, null, true)).changes), {
    'gone.txt': undefined,
    'staged.txt': at + 2000,
    'tracked.txt': at,
    'new.txt': at + 1000,
    'side/': undefined
  })
  assert.ok((await workingTree(dir, null)).changes.every((change) => !('writtenAt' in change)))
  // no more files are looked at than the cap, whatever the list holds
  const capped = await withWriteTimes(dir, (await readStatus(dir)).changes, 2)
  assert.equal(capped.filter((change) => change.writtenAt !== undefined).length, 2)
  await git('worktree', 'remove', '--force', 'side')
})

test('push publishes a new branch to its remote with an upstream, then pull fast-forwards', async () => {
  const remote = await mkdtemp(join(tmpdir(), 'orca-gh-remote-'))
  await run('git', ['-C', remote, 'init', '-q', '--bare'])
  const dir = await repo()
  await assert.rejects(runChangeAction(dir, { kind: 'push' }), /no remote/)
  await run('git', ['-C', dir, 'remote', 'add', 'origin', remote])
  await assert.rejects(runChangeAction(dir, { kind: 'pull' }), /no upstream/)

  assert.equal(await runChangeAction(dir, { kind: 'push' }), 'Published main to origin')
  const published = await readStatus(dir)
  assert.deepEqual([published.upstream, published.ahead], ['origin/main', 0])

  await writeFile(join(dir, 'tracked.txt'), 'two\n')
  await runChangeAction(dir, { kind: 'stage', paths: ['tracked.txt'] })
  await runChangeAction(dir, { kind: 'commit', message: 'second' })
  assert.equal((await readStatus(dir)).ahead, 1)
  assert.equal(await runChangeAction(dir, { kind: 'push' }), 'Pushed main to origin')
  assert.equal((await readStatus(dir)).ahead, 0)
  assert.equal(await runChangeAction(dir, { kind: 'pull' }), 'Pulled origin/main')
})

test('commit & push and amend: a pushed commit is never amended, nothing is forced', async () => {
  const remote = await mkdtemp(join(tmpdir(), 'orca-gh-remote-'))
  await run('git', ['-C', remote, 'init', '-q', '--bare', '-b', 'main'])
  const dir = await repo()
  await run('git', ['-C', dir, 'remote', 'add', 'origin', remote])
  await runChangeAction(dir, { kind: 'push' })

  await writeFile(join(dir, 'tracked.txt'), 'two\n')
  await runChangeAction(dir, { kind: 'stage', paths: ['tracked.txt'] })
  await runChangeAction(dir, { kind: 'commit', message: 'second' })
  // the commit is only here: its message can change, and an empty one keeps it
  assert.match(await runChangeAction(dir, { kind: 'commit', message: 'second, better', amend: true }), /^Amended/)
  assert.match(await runChangeAction(dir, { kind: 'commit', message: '', amend: true }), /^Amended/)
  const subject = await run('git', ['-C', dir, 'log', '-1', '--format=%s'])
  assert.equal(subject.trim(), 'second, better')

  await writeFile(join(dir, 'tracked.txt'), 'three\n')
  await runChangeAction(dir, { kind: 'stage', paths: ['tracked.txt'] })
  assert.match(await runChangeAction(dir, { kind: 'commit', message: 'third', push: true }), /Pushed main to origin$/)
  assert.equal((await readStatus(dir)).ahead, 0)
  await assert.rejects(runChangeAction(dir, { kind: 'commit', message: 'again', amend: true }), /force push/)
})

test('the last commit is undone back into staged changes and its message, never once pushed', async () => {
  const remote = await mkdtemp(join(tmpdir(), 'orca-gh-remote-'))
  await run('git', ['-C', remote, 'init', '-q', '--bare', '-b', 'main'])
  const dir = await repo()
  // the first commit has nothing to go back to
  await assert.rejects(undoCommit(dir), /first commit/)
  await run('git', ['-C', dir, 'remote', 'add', 'origin', remote])
  await runChangeAction(dir, { kind: 'push' })

  await writeFile(join(dir, 'tracked.txt'), 'two\n')
  await runChangeAction(dir, { kind: 'stage', paths: ['tracked.txt'] })
  await runChangeAction(dir, { kind: 'commit', message: 'second\n\nwith a body' })
  const undone = await undoCommit(dir)
  assert.match(undone.message, /^Undid the commit/)
  assert.equal(undone.draft, 'second\n\nwith a body')
  const after = await readStatus(dir)
  assert.equal(after.ahead, 0)
  assert.deepEqual(
    after.changes.map((change) => [change.area, change.path]),
    [['staged', 'tracked.txt']]
  )
  assert.equal(await readFile(join(dir, 'tracked.txt'), 'utf8'), 'two\n')

  // once pushed, undoing it would need a force push
  await runChangeAction(dir, { kind: 'commit', message: 'second', push: true })
  await assert.rejects(undoCommit(dir), /force push/)
})

test('stashes are named by their commit, and branches are created and switched by name', async () => {
  const dir = await repo()
  await assert.rejects(runChangeAction(dir, { kind: 'stash', message: '' }), /no changes to stash/)
  await writeFile(join(dir, 'tracked.txt'), 'two\n')
  await writeFile(join(dir, 'new.txt'), 'new\n')
  assert.equal(await runChangeAction(dir, { kind: 'stash', message: 'keep this' }), 'Stashed 2 changes')
  assert.deepEqual((await readStatus(dir)).changes, [])
  const [entry] = await listStashes(dir)
  assert.deepEqual([entry!.branch, entry!.message, entry!.ref], ['main', 'keep this', 'stash@{0}'])
  await assert.rejects(runChangeAction(dir, { kind: 'stashPop', oid: 'f'.repeat(40) }), /stash is gone/)
  assert.equal(await runChangeAction(dir, { kind: 'stashPop', oid: entry!.oid }), 'Applied and dropped the stash')
  assert.equal((await readStatus(dir)).changes.length, 2)
  assert.deepEqual(await listStashes(dir), [])

  await assert.rejects(runChangeAction(dir, { kind: 'createBranch', name: '--force' }), /not a valid branch name/)
  await assert.rejects(runChangeAction(dir, { kind: 'createBranch', name: 'bad..name' }), /not a valid branch name/)
  await assert.rejects(runChangeAction(dir, { kind: 'createBranch', name: 'main' }), /already exists/)
  assert.equal(
    await runChangeAction(dir, { kind: 'createBranch', name: 'feat/x' }),
    'Created feat/x and switched to it'
  )
  assert.equal((await readStatus(dir)).branch, 'feat/x')
  await assert.rejects(switchBranch(dir, 'nope'), /no local branch/)
  assert.deepEqual(await switchBranch(dir, 'main'), { status: 'switched', message: 'Switched to main' })
  const branches = await listBranches(dir)
  assert.deepEqual(branches.map((branch) => [branch.name, branch.current]).sort(), [
    ['feat/x', false],
    ['main', true]
  ])
})

test('branch and stash lists are read from their formats', () => {
  assert.deepEqual(parseBranches('main\x1f*\x1f/repo\nfeat\x1f \x1f\n'), [
    { name: 'main', current: true, checkedOutAt: '/repo' },
    { name: 'feat', current: false, checkedOutAt: null }
  ])
  const stashes = parseStashes(
    'abc\x1fstash@{0}\x1fOn main: wip\x1f2026-01-01T00:00:00Z\0\ndef\x1fstash@{1}\x1fWIP on feat: 1234567 msg\x1f2026-01-01T00:00:00Z\0'
  )
  assert.deepEqual(
    stashes.map((each) => [each.oid, each.ref, each.branch, each.message]),
    [
      ['abc', 'stash@{0}', 'main', 'wip'],
      ['def', 'stash@{1}', 'feat', '1234567 msg']
    ]
  )
})

test("git's refusal to switch names the files it would overwrite, or the worktree that has the branch", () => {
  assert.deepEqual(switchRefusal("fatal: 'main' is already used by worktree at 'C:/work/crm'\n"), {
    worktree: 'C:/work/crm'
  })
  assert.deepEqual(switchRefusal("fatal: 'main' is already checked out at '/work/crm'\n"), { worktree: '/work/crm' })
  const dirty = [
    'error: Your local changes to the following files would be overwritten by checkout:',
    '\ttracked.txt',
    '\tsrc/a b.ts',
    'Please commit your changes or stash them before you switch branches.',
    'error: The following untracked working tree files would be overwritten by checkout:',
    '\tnew.txt',
    'Aborting'
  ].join('\n')
  assert.deepEqual(switchRefusal(dirty), { files: ['tracked.txt', 'src/a b.ts', 'new.txt'] })
  assert.equal(switchRefusal('fatal: invalid reference: x\n'), null)
})

test('a switch reaches any branch: one in another worktree shows that worktree, changes in the way are kept', async () => {
  const dir = await repo()
  const git = (cwd: string, ...args: string[]) => run('git', ['-C', cwd, ...args])
  await git(dir, 'branch', 'feat')
  await git(dir, 'branch', 'side')
  const other = join(dir, '..', `${dir.split(/[\\/]/).pop()}-wt`)
  await git(dir, 'worktree', 'add', '-q', other, 'feat')

  // main is the one shown, feat is in the other worktree: Git refuses a second checkout of either
  assert.deepEqual(await switchBranch(dir, 'main'), { status: 'current' })
  const elsewhere = await switchBranch(dir, 'feat')
  assert.equal(elsewhere.status, 'elsewhere')
  assert.equal(
    elsewhere.status === 'elsewhere' && elsewhere.dir.replace(/\\/g, '/').toLowerCase(),
    other.replace(/\\/g, '/').toLowerCase()
  )
  const back = await switchBranch(other, 'main')
  assert.equal(back.status, 'elsewhere')
  assert.equal((await readStatus(other)).branch, 'feat')

  // side changes tracked.txt: an edit of it stops the switch, and nothing moves
  await git(dir, 'switch', '-q', 'side')
  await writeFile(join(dir, 'tracked.txt'), 'side\n')
  await git(dir, 'commit', '-qam', 'side')
  await git(dir, 'switch', '-q', 'main')
  await writeFile(join(dir, 'tracked.txt'), 'mine\n')
  await writeFile(join(dir, 'loose.txt'), 'untracked\n')
  assert.deepEqual(await switchBranch(dir, 'side'), { status: 'blocked', files: ['tracked.txt'] })
  assert.equal((await readStatus(dir)).branch, 'main')
  assert.equal(await readFile(join(dir, 'tracked.txt'), 'utf8'), 'mine\n')

  // stashing first switches, and the work waits in the stash list, untracked file included
  const stashed = await switchBranch(dir, 'side', true)
  assert.deepEqual(stashed, {
    status: 'switched',
    message: 'Switched to side; the changes on main are stashed, apply them from Stashes'
  })
  assert.equal((await readStatus(dir)).branch, 'side')
  assert.deepEqual((await readStatus(dir)).changes, [])
  const [entry] = await listStashes(dir)
  assert.equal(entry!.message, 'Git for Agents: main, before switching to side')
  await git(dir, 'switch', '-q', 'main')
  await git(dir, 'stash', 'pop', '-q')
  assert.equal(await readFile(join(dir, 'tracked.txt'), 'utf8'), 'mine\n')
  assert.equal(await readFile(join(dir, 'loose.txt'), 'utf8'), 'untracked\n')

  // changes Git can carry along do not stop a switch
  await git(dir, 'checkout', '-q', '--', 'tracked.txt')
  assert.deepEqual(await switchBranch(dir, 'side'), { status: 'switched', message: 'Switched to side' })
  assert.ok(existsSync(join(dir, 'loose.txt')))
  await git(dir, 'worktree', 'remove', '--force', other)
})
