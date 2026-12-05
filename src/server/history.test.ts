import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { readStatus } from './changes.ts'
import { run } from './exec.ts'
import { branchCommits, commitFileDiff, commitFiles, isObjectName, parseLog, parseNameStatus } from './history.ts'

test('a log record keeps a subject with any character, and name-status keeps renames', () => {
  const out = [
    'a1\x1fa\x1fAda\x1f2026-01-01T00:00:00Z\x1ffix: x\x1fy',
    '\nb2\x1fb\x1fBo\x1f2026-01-02T00:00:00Z\x1ffeat',
    ''
  ].join('\0')
  assert.deepEqual(parseLog(out), [
    { oid: 'a1', short: 'a', author: 'Ada', date: '2026-01-01T00:00:00Z', subject: 'fix: x\x1fy' },
    { oid: 'b2', short: 'b', author: 'Bo', date: '2026-01-02T00:00:00Z', subject: 'feat' }
  ])
  const files = parseNameStatus(['M', 'a b.ts', 'R087', 'old.ts', 'new.ts', 'D', 'gone.ts', ''].join('\0'))
  assert.deepEqual(files, {
    files: [
      { path: 'a b.ts', from: null, status: 'M' },
      { path: 'new.ts', from: 'old.ts', status: 'R' },
      { path: 'gone.ts', from: null, status: 'D' }
    ],
    truncated: false
  })
  assert.equal(parseNameStatus(['A', 'x', 'A', 'y', ''].join('\0'), 1).truncated, true)
})

test('only an object name is taken as a commit, never an option or a range', () => {
  assert.equal(isObjectName('0123abc'), true)
  assert.equal(isObjectName('--output=x'), false)
  assert.equal(isObjectName('HEAD~1'), false)
  assert.equal(isObjectName('abc..def'), false)
})

test('outgoing, incoming and recent commits around the upstream, each with its files and diffs', async () => {
  const remote = await mkdtemp(join(tmpdir(), 'orca-gh-hist-remote-'))
  await run('git', ['-C', remote, 'init', '-q', '--bare', '-b', 'main'])
  const dir = await mkdtemp(join(tmpdir(), 'orca-gh-hist-'))
  const git = (...args: string[]) => run('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@e', ...args])
  await git('init', '-q', '-b', 'main')
  await git('config', 'core.autocrlf', 'false')
  const kept = 'kept\n'.repeat(8)
  await writeFile(join(dir, 'a.txt'), `one\n${kept}`)
  await git('add', '.')
  await git('commit', '-q', '-m', 'first')

  // no remote yet: every commit is outgoing
  let commits = await branchCommits(dir, await readStatus(dir))
  assert.deepEqual([commits.outgoing.map((c) => c.subject), commits.against], [['first'], null])

  await git('remote', 'add', 'origin', remote)
  await git('push', '-q', '-u', 'origin', 'main')
  await writeFile(join(dir, 'a.txt'), `two\n${kept}`)
  await git('mv', 'a.txt', 'b.txt')
  await git('commit', '-q', '-am', 'second')
  // someone else pushed meanwhile
  const other = await mkdtemp(join(tmpdir(), 'orca-gh-hist-other-'))
  await run('git', ['clone', '-q', remote, other])
  await run('git', [
    '-C',
    other,
    '-c',
    'user.name=T',
    '-c',
    'user.email=t@e',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'theirs'
  ])
  await run('git', ['-C', other, 'push', '-q'])
  await git('fetch', '-q')

  commits = await branchCommits(dir, await readStatus(dir))
  assert.equal(commits.against, 'origin/main')
  assert.deepEqual(
    commits.outgoing.map((c) => c.subject),
    ['second']
  )
  assert.deepEqual(
    commits.incoming.map((c) => c.subject),
    ['theirs']
  )
  assert.deepEqual(
    commits.recent.map((c) => c.subject),
    ['first']
  )

  const second = commits.outgoing[0]!.oid
  const { files } = await commitFiles(dir, second)
  assert.deepEqual(
    files.map((f) => [f.status, f.from, f.path]),
    [['R', 'a.txt', 'b.txt']]
  )
  assert.match((await commitFileDiff(dir, second, 'b.txt')).patch ?? '', /-one\n\+two/)
  // the root commit has no parent to compare with
  const root = commits.recent[0]!.oid
  assert.deepEqual((await commitFiles(dir, root)).files, [
    { path: 'a.txt', from: null, status: 'A', added: 9, removed: 0 }
  ])
  // each commit carries the lines and files it changed
  assert.deepEqual([commits.outgoing[0]!.files, commits.outgoing[0]!.added, commits.outgoing[0]!.removed], [1, 1, 1])
  await assert.rejects(commitFileDiff(dir, second, '../etc/passwd'), /no such change/)
  await assert.rejects(commitFiles(dir, '--output=x'), /not a commit/)
})
