import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { t } from '../i18n.ts'
import { listStashes, readStatus, runChangeAction } from './changes.ts'
import { run } from './exec.ts'
import { commitFileDiff, MAX_COMMIT_FILES } from './history.ts'
import { dropStash, popStash, stashFiles } from './stash.ts'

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
