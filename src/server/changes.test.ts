import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { diffOf, hunksOf, parseStatus, readStatus, runChangeAction } from './changes.ts'
import { gitReason, run } from './exec.ts'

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
    { area: 'staged', path: 'src/both edited.ts', from: null, status: 'M' },
    { area: 'unstaged', path: 'src/both edited.ts', from: null, status: 'M' },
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

test('a diff keeps its hunks, and a binary file has none to show', () => {
  const diff = ['diff --git a/x b/x', 'index 1..2 100644', '--- a/x', '+++ b/x', '@@ -1 +1 @@', '-a', '+b', ''].join(
    '\n'
  )
  assert.deepEqual(hunksOf(diff), { patch: '@@ -1 +1 @@\n-a\n+b', truncated: false })
  assert.deepEqual(hunksOf('diff --git a/x b/x\nBinary files a/x and b/x differ\n'), { patch: null, truncated: false })
  assert.deepEqual(hunksOf('@@ -1 +1 @@\n-a\n+b', 2), { patch: '@@ -1 +1 @@\n-a', truncated: true })
})

test("git's refusal is the line that says why, not the push's first line", () => {
  const rejected = [
    'To github.com:me/repo.git',
    ' ! [rejected]        main -> main (fetch first)',
    "error: failed to push some refs to 'github.com:me/repo.git'",
    'hint: Updates were rejected because the remote contains work that you do not'
  ].join('\n')
  assert.equal(gitReason(rejected), 'Push rejected: [rejected]        main -> main (fetch first)')
  assert.equal(
    gitReason("fatal: 'nowhere' does not appear to be a git repository\nfatal: Could not read"),
    "'nowhere' does not appear to be a git repository"
  )
  assert.equal(gitReason('Author identity unknown\n*** Please tell me who you are.'), 'Author identity unknown')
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

test('stage, unstage, discard and commit act only on what git status lists', async () => {
  const dir = await repo()
  await writeFile(join(dir, 'tracked.txt'), 'two\n')
  await writeFile(join(dir, 'new [1].txt'), 'fresh\n')
  const areas = async () => (await readStatus(dir)).changes.map((change) => `${change.area}:${change.path}`)
  assert.deepEqual(await areas(), ['unstaged:tracked.txt', 'untracked:new [1].txt'])

  assert.deepEqual(await diffOf(dir, 'unstaged', 'tracked.txt'), { patch: '@@ -1 +1 @@\n-one\n+two', truncated: false })
  assert.deepEqual(await diffOf(dir, 'untracked', 'new [1].txt'), { patch: '@@ -0,0 +1 @@\n+fresh', truncated: false })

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
