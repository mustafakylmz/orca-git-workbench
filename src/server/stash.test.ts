import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { assert, test } from 'orca/testing'
import { t } from '../i18n.ts'
import { listStashes, readStatus, runChangeAction, switchBranch } from './changes.ts'
import { run } from './exec.ts'
import { commitFileDiff, MAX_COMMIT_FILES } from './history.ts'
import { dropStash, popStash, stashAll, stashFiles } from './stash.ts'

async function repo() {
  const dir = await mkdtemp(join(tmpdir(), 'orca-gw-stash-'))
  const git = (...args: string[]) => run('git', ['-C', dir, ...args]).then((out) => out.trim())
  const write = (path: string, text: string) => writeFile(join(dir, path), text)
  await git('init', '-q', '-b', 'main')
  await git('config', 'user.name', 'Test')
  await git('config', 'user.email', 'test@example.com')
  await git('config', 'core.autocrlf', 'false')
  await mkdir(join(dir, 'src'))
  for (const name of ['a', 'b', 'c', 'gone', 'old']) await write(`src/${name}.ts`, `${name} one\n${name} two\n`)
  await git('add', '.')
  await git('commit', '-q', '-m', 'first')
  const stash = async (message: string) => {
    await git('stash', 'push', '-q', '--include-untracked', '--message', message)
    return git('rev-parse', 'stash@{0}')
  }
  const names = async () => (await listStashes(dir)).map((each) => each.message)
  const status = () => run('git', ['-C', dir, 'status', '--porcelain']).then((out) => out.split('\n').filter(Boolean))
  return { dir, git, write, stash, names, status }
}

test('a stash opens to every file it holds: changed, deleted, renamed, only staged and untracked', async () => {
  const { dir, git, write, stash } = await repo()
  await write('src/a.ts', 'a one\na 2\na three\n')
  await rm(join(dir, 'src/gone.ts'))
  await git('mv', 'src/old.ts', 'src/new.ts')
  // staged, then put back on disk: only the staged part of the stash has it, and `git stash show` leaves it out
  await write('src/b.ts', 'b staged\n')
  await git('add', 'src/b.ts')
  await write('src/b.ts', 'b one\nb two\n')
  await write('loose file.md', 'x\ny\nz\n')
  const oid = await stash('everything')
  const { files, fileCount } = await stashFiles(dir, oid)
  assert.equal(fileCount, 5)
  assert.deepEqual(
    files.map((file) => [file.status, file.path, file.from, file.added, file.removed]),
    [
      ['M', 'src/a.ts', null, 2, 1],
      ['D', 'src/gone.ts', null, 0, 2],
      ['R', 'src/new.ts', 'src/old.ts', 0, 0],
      ['M', 'src/b.ts', null, 1, 2],
      ['?', 'loose file.md', null, 3, 0]
    ]
  )
  const diff = async (path: string) => {
    const file = files.find((each) => each.path === path)!
    return (await commitFileDiff(dir, file.holder, path)).patch ?? ''
  }
  assert.match(await diff('src/a.ts'), /-a two\n\+a 2\n\+a three/)
  assert.match(await diff('src/b.ts'), /\+b staged/)
  // the untracked files sit in the stash's third parent
  assert.equal(files.at(-1)!.holder, await git('rev-parse', `${oid}^3`))
  assert.match(await diff('loose file.md'), /\+x\n\+y\n\+z/)
  // only a stash on the list opens, whatever commit is asked for
  await assert.rejects(stashFiles(dir, await git('rev-parse', 'HEAD')), /stash is gone/)
})

test('a stash of tracked files only has no third part, and a huge one is counted whole', async () => {
  const { dir, write, stash } = await repo()
  await write('src/a.ts', 'a\n')
  const small = await stash('small')
  assert.deepEqual(
    (await stashFiles(dir, small)).files.map((file) => file.path),
    ['src/a.ts']
  )
  await mkdir(join(dir, 'gen'))
  const many = Array.from({ length: MAX_COMMIT_FILES + 3 }, (_, i) => `gen/${i}.txt`)
  await Promise.all(many.map((path) => write(path, 'x\n')))
  const large = await stashFiles(dir, await stash('large'))
  assert.deepEqual([large.files.length, large.fileCount], [MAX_COMMIT_FILES, MAX_COMMIT_FILES + 3])
})

test('Drop removes the stash that was looked at, even when the list moves under it', async () => {
  const { dir, git, write, stash, names } = await repo()
  const oids: Record<string, string> = {}
  for (const name of ['one', 'two', 'three']) {
    await write('src/a.ts', `${name}\n`)
    oids[name] = await stash(name)
  }
  // its place moved since the panel read the list: another worktree stashed meanwhile
  await write('src/a.ts', 'four\n')
  await stash('four')
  await runChangeAction(dir, { kind: 'stashDrop', oid: oids.two! })
  assert.deepEqual(await names(), ['four', 'three', 'one'])

  // and it moves again between reading its place and dropping it: the one hit by mistake goes back
  let raced = 0
  await dropStash(dir, oids.three!, async (at) => {
    const list = await listStashes(at)
    if (raced++ === 0) {
      await write('src/c.ts', 'five\n')
      await stash('five')
    }
    return list
  })
  assert.equal(raced, 2)
  assert.deepEqual((await names()).sort(), ['five', 'four', 'one'])

  // a list that never holds still loses nothing
  const before = (await names()).length
  let added = 0
  await assert.rejects(
    dropStash(dir, oids.one!, async (at) => {
      const list = await listStashes(at)
      await write('src/c.ts', `busy ${added}\n`)
      await stash(`busy ${added++}`)
      return list
    }),
    (error) => (error as Error).message === t('git.stashBusy')
  )
  const after = await names()
  assert.equal(after.length, before + added)
  assert.ok(after.includes('one'))
  // dropped already, by another worktree: nothing else is dropped in its place
  await assert.rejects(dropStash(dir, oids.two!), /stash is gone/)
  assert.equal((await names()).length, after.length)
})

/** Four stashes, D the oldest and A on top, and what another worktree does between reading the list and the drop. */
async function raced(target: string, meanwhile: (git: (...args: string[]) => Promise<string>) => Promise<unknown>) {
  const { dir, git, write, stash, names } = await repo()
  const oids: Record<string, string> = {}
  for (const name of ['D', 'C', 'B', 'A']) {
    await write('src/a.ts', `${name}\n`)
    oids[name] = await stash(name)
  }
  let reads = 0
  const said = await dropStash(dir, oids[target]!, async (at) => {
    const list = await listStashes(at)
    if (reads++ === 0) await meanwhile(git)
    return list
  })
  return { said, left: await names() }
}

test('a list that moves under a drop loses and doubles nothing, and a stash that had to move is named', async () => {
  // an earlier one goes: D slides into C's place, is dropped, and can only come back on top
  const one = await raced('C', (git) => git('stash', 'drop', 'stash@{0}'))
  assert.deepEqual(one.left, ['D', 'B'])
  assert.equal(one.said, `${t('git.stashDropped')}. ${t('git.stashMoved', 'D')}`)
  // two earlier ones go: C's old place is past the end of the list, so it is looked up again
  const two = await raced('D', async (git) => {
    await git('stash', 'drop', 'stash@{0}')
    await git('stash', 'drop', 'stash@{0}')
  })
  assert.deepEqual([two.left, two.said], [['C'], t('git.stashDropped')])
  // the list holds still: nothing moves and nothing more is said
  const none = await raced('B', async () => undefined)
  assert.deepEqual([none.left, none.said], [['A', 'C', 'D'], t('git.stashDropped')])
})

test('the panel takes stash actions of one repository in turn, whichever worktrees they come from', async () => {
  const { dir, git, write, stash, names } = await repo()
  const other = join(dir, '..', `${basename(dir)}-wt`)
  await git('worktree', 'add', '-q', '-b', 'side', other)
  const oids: string[] = []
  for (let i = 0; i < 6; i++) {
    await write('src/a.ts', `${i}\n`)
    oids.push(await stash(`s${i}`))
  }
  // dropped all at once, from two worktrees: each takes its own, and what stays keeps its order
  const drops = [0, 2, 3, 5].map((i) => runChangeAction(i % 2 ? dir : other, { kind: 'stashDrop', oid: oids[i]! }))
  assert.deepEqual(new Set(await Promise.all(drops)), new Set([t('git.stashDropped')]))
  assert.deepEqual(await names(), ['s4', 's1'])
  await git('worktree', 'remove', '--force', other)
})

test("an answer of Git's that names no stash is never taken for success", async () => {
  const { dir, write, stash, names } = await repo()
  await write('src/a.ts', 'one\n')
  const one = await stash('one')
  await write('src/a.ts', 'two\n')
  await stash('two')
  const silent = async () => 'Verworfen.'
  await assert.rejects(
    dropStash(dir, one, listStashes, silent),
    (error) => (error as Error).message === t('git.stashUnclear')
  )
  assert.deepEqual(await names(), ['two', 'one'])
  // gone from the list, and it alone: then it was dropped, whatever the words
  const quiet = async (at: string, ref: string) => {
    await run('git', ['-C', at, 'stash', 'drop', '-q', ref])
    return ''
  }
  assert.equal(await dropStash(dir, one, listStashes, quiet), t('git.stashDropped'))
  assert.deepEqual(await names(), ['two'])
})

test('the panel knows its own stash from one another worktree makes at the same moment', async () => {
  const { dir, git, write, names } = await repo()
  const other = join(dir, '..', `${basename(dir)}-wt`)
  await git('worktree', 'add', '-q', '-b', 'side', other)
  await write('src/a.ts', 'mine\n')
  let reads = 0
  const { made, oid } = await stashAll(dir, 'before switching', async (at) => {
    // another agent stashes, with the very same words, right after the panel did
    if (reads++ === 1) {
      await writeFile(join(other, 'src/b.ts'), 'theirs\n')
      await run('git', ['-C', other, 'stash', 'push', '-q', '--message', 'before switching'])
    }
    return listStashes(at)
  })
  assert.equal(made, true)
  assert.notEqual(oid, await git('rev-parse', 'refs/stash'))
  assert.match(await git('show', `${oid}:src/a.ts`), /mine/)
  assert.equal((await names()).length, 2)
  // with nothing Git would stash, an older stash is never taken for a new one
  assert.deepEqual(await stashAll(dir, 'before switching'), { made: false, oid: null })
  await git('worktree', 'remove', '--force', other)

  // a switch that fails puts back its own changes and leaves the other stashes alone
  await git('stash', 'drop', '-q', 'stash@{1}')
  await git('branch', 'feat')
  await write('src/c.ts', 'mine\n')
  await writeFile(
    join(dir, '.git', 'hooks', 'reference-transaction'),
    '#!/bin/sh\n[ "$1" = prepared ] && grep -q " HEAD$" && exit 1\nexit 0\n'
  )
  await chmod(join(dir, '.git', 'hooks', 'reference-transaction'), 0o755)
  await assert.rejects(switchBranch(dir, 'feat', true))
  await rm(join(dir, '.git', 'hooks', 'reference-transaction'))
  assert.equal(await readFile(join(dir, 'src/c.ts'), 'utf8'), 'mine\n')
  assert.deepEqual(await names(), ['before switching'])
})

test('a stash is dropped only once all of it is back: a file staged and then edited again keeps it', async () => {
  const { dir, git, write, names } = await repo()
  const lines = (first: string, last: string) =>
    [first, ...Array.from({ length: 18 }, (_, i) => `line ${i + 2}`), last, ''].join('\n')
  await write('src/b.ts', lines('line 1', 'line 20'))
  await git('commit', '-q', '-am', 'long')
  // one edit staged, then put back and another made in the same file: each part holds what the other lacks
  await write('src/b.ts', lines('STAGED', 'line 20'))
  await git('add', 'src/b.ts')
  await write('src/b.ts', lines('line 1', 'WORKTREE'))
  await git('stash', 'push', '-q', '--message', 'both')
  const oid = await git('rev-parse', 'stash@{0}')
  await write('src/b.ts', lines('MAIN', 'line 20'))
  await git('commit', '-q', '-am', 'moved on')
  assert.equal(await popStash(dir, oid), t('git.stashAppliedKept'))
  assert.equal(await readFile(join(dir, 'src/b.ts'), 'utf8'), lines('MAIN', 'WORKTREE'))
  assert.deepEqual(await names(), ['both'])
  assert.match(await git('show', `${oid}^2:src/b.ts`), /^STAGED/)
})

test('applying takes the stash that was looked at, staged part and all, and drops it', async () => {
  const { dir, git, write, stash, names, status } = await repo()
  await write('src/b.ts', 'b staged\n')
  await git('add', 'src/b.ts')
  await write('src/b.ts', 'b one\nb two\n')
  await write('src/a.ts', 'a edited\n')
  await write('loose.md', 'x\n')
  const oid = await stash('mine')
  await write('src/c.ts', 'other\n')
  await stash('other')
  assert.equal(await runChangeAction(dir, { kind: 'stashPop', oid }), t('git.stashApplied'))
  // the edit that was only staged is back too
  assert.deepEqual(await status(), [' M src/a.ts', 'MM src/b.ts', '?? loose.md'])
  assert.equal(await git('show', ':src/b.ts'), 'b staged')
  assert.deepEqual(await names(), ['other'])
})

test('a stash that does not fit is never dropped', async () => {
  const { dir, git, write, stash, names } = await repo()
  await write('src/a.ts', 'a stashed\na two\n')
  const clash = await stash('clash')
  await write('src/a.ts', 'a committed\na two\n')
  await git('commit', '-q', '-am', 'moved on')
  await assert.rejects(popStash(dir, clash), (error) => (error as Error).message === t('git.stashConflicts'))
  assert.ok((await readStatus(dir)).changes.some((change) => change.area === 'conflict'))
  assert.deepEqual(await names(), ['clash'])
  await git('checkout', '-q', '-f', 'HEAD')

  // edits in the way: nothing is applied, the edit and the stash both stay
  await write('src/a.ts', 'in the way\n')
  await assert.rejects(popStash(dir, clash), (error) =>
    (error as Error).message.startsWith(t('git.explainLocalChanges'))
  )
  assert.equal(await readFile(join(dir, 'src/a.ts'), 'utf8'), 'in the way\n')
  assert.deepEqual(await names(), ['clash'])
  await git('checkout', '-q', '-f', 'HEAD')
  await dropStash(dir, clash)

  // the files fit but the staged part does not, and it holds an edit they lack: applied, and kept
  await write('src/b.ts', 'b staged\n')
  await git('add', 'src/b.ts')
  await write('src/b.ts', 'b one\nb two\n')
  await write('src/c.ts', 'c edited\n')
  const partly = await stash('partly')
  await write('src/b.ts', 'b committed\n')
  await git('commit', '-q', '-am', 'b moved on')
  assert.equal(await popStash(dir, partly), t('git.stashAppliedKept'))
  assert.equal(await readFile(join(dir, 'src/c.ts'), 'utf8'), 'c edited\n')
  assert.deepEqual(await names(), ['partly'])
})
