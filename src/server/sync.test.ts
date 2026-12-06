import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { t } from '../i18n.ts'
import { planMerge, runMerge, undoable, undoMerge } from './branches.ts'
import { MAX_CHANGES, readStatus, runChangeAction } from './changes.ts'
import { run } from './exec.ts'
import { combine, startSync, syncFileDiff } from './sync.ts'

type Files = Record<string, string | null>

const said = (error: unknown) => (error as Error).message

const gitIn =
  (dir: string) =>
  (...args: string[]) =>
    run('git', ['-C', dir, ...args]).then((out) => out.trim())

async function commit(dir: string, message: string, files: Files): Promise<string> {
  const git = gitIn(dir)
  for (const [path, text] of Object.entries(files)) {
    if (text === null) await git('rm', '-q', path)
    else {
      await mkdir(join(dir, path, '..'), { recursive: true })
      await writeFile(join(dir, path), text)
      await git('add', '-f', path)
    }
  }
  await git('commit', '-q', '-m', message)
  return git('rev-parse', 'HEAD')
}

/** A throwaway remote with two clones of it: `dir`, the folder the panel shows, and `other`, someone else's. */
async function clones(base: Files = { 'shared.txt': 'one\ntwo\nthree\n' }) {
  const root = await mkdtemp(join(tmpdir(), 'orca-gw-sync-'))
  const [remote, dir, other] = ['remote.git', 'mine', 'theirs'].map((name) => join(root, name)) as [
    string,
    string,
    string
  ]
  await run('git', ['init', '-q', '--bare', '-b', 'main', remote])
  for (const clone of [dir, other]) {
    await run('git', ['clone', '-q', '-c', 'core.autocrlf=false', remote, clone])
    const git = gitIn(clone)
    await git('config', 'user.name', 'Test')
    await git('config', 'user.email', 'test@example.com')
    await git('symbolic-ref', 'HEAD', 'refs/heads/main')
    if (clone === dir) {
      await commit(dir, 'first', base)
      await git('push', '-q', '-u', 'origin', 'main')
    } else {
      await git('fetch', '-q')
      await git('switch', '-q', '-C', 'main', '--track', 'origin/main')
    }
  }
  const theirs = async (message: string, files: Files) => {
    const oid = await commit(other, message, files)
    await gitIn(other)('push', '-q', 'origin', 'main')
    return oid
  }
  return { dir, other, remote, git: gitIn(dir), theirs, onRemote: () => gitIn(remote)('rev-parse', 'main') }
}

/** Everything a refused or failed merge must leave alone: the branch, the index, every file and its text. */
async function snapshot(dir: string) {
  const git = gitIn(dir)
  const files: Record<string, string | null> = {}
  const walk = async (at: string) => {
    for (const entry of await readdir(join(dir, at), { withFileTypes: true })) {
      const path = at ? `${at}/${entry.name}` : entry.name
      if (path === '.git') continue
      files[path] = entry.isDirectory() ? null : await readFile(join(dir, path), 'utf8')
      if (entry.isDirectory()) await walk(path)
    }
  }
  await walk('')
  return {
    head: await git('rev-parse', 'HEAD'),
    branch: await git('symbolic-ref', 'HEAD'),
    index: await git('ls-files', '--stage'),
    status: await git('status', '--porcelain=v1', '--untracked-files=all'),
    stash: await git('stash', 'list'),
    files
  }
}

async function preview(dir: string) {
  const outcome = await startSync(dir)
  if (outcome.status !== 'preview') throw new Error(`no preview: ${outcome.message}`)
  return outcome.plan
}

test('both sides moved: a fast-forward pull is refused, Sync previews by name, combines here and leaves the push to Push', async () => {
  const { dir, git, theirs, onRemote } = await clones()
  await commit(dir, 'mine', { 'mine.txt': 'm\n' })
  await theirs('theirs 1', { 'docs/guide.md': 'a\nb\n' })
  const tip = await theirs('theirs 2', { 'shared.txt': 'ONE\ntwo\nthree\n' })
  await runChangeAction(dir, { kind: 'fetch' })
  const diverged = await readStatus(dir)
  assert.deepEqual([diverged.ahead, diverged.behind], [1, 2])
  // the state in which the panel offers Sync is the one in which `pull --ff-only`, all Sync once ran, fails
  await assert.rejects(runChangeAction(dir, { kind: 'pull' }), (error) =>
    said(error).startsWith(t('git.explainDiverged'))
  )

  const before = await snapshot(dir)
  const plan = await preview(dir)
  assert.deepEqual([plan.base, plan.upstream, plan.tip], ['main', 'origin/main', tip])
  assert.deepEqual([plan.mine, plan.theirs, plan.fileCount], [1, 2, 2])
  assert.deepEqual(
    plan.files.map((file) => [file.path, file.status, file.added, file.removed]),
    [
      ['docs/guide.md', 'A', 2, 0],
      ['shared.txt', 'M', 1, 1]
    ]
  )
  assert.deepEqual([plan.conflict, plan.conflicts, plan.blocked], [false, [], null])
  assert.match((await syncFileDiff(dir, plan.tip, 'shared.txt')).patch ?? '', /-one\n\+ONE/)
  await assert.rejects(syncFileDiff(dir, plan.tip, 'mine.txt'), /no such change/)
  // looking changes nothing
  assert.deepEqual(await snapshot(dir), before)

  const done = await combine(dir, plan)
  assert.deepEqual(done.undo.merged, ['origin/main'])
  assert.equal(await readFile(join(dir, 'shared.txt'), 'utf8'), 'ONE\ntwo\nthree\n')
  assert.equal(await git('log', '-1', '--format=%s'), "Merge remote-tracking branch 'origin/main'")
  assert.equal(await git('rev-parse', 'HEAD^1'), before.head)
  assert.equal(await git('rev-parse', 'HEAD^2'), tip)
  // nothing was pushed; what is left is a plain push
  assert.equal(await onRemote(), tip)
  const after = await readStatus(dir)
  assert.deepEqual([after.ahead, after.behind, after.changes], [2, 0, []])

  // Undo merge takes it back, and Sync can start over
  assert.equal(await undoable(dir, done.undo), true)
  await undoMerge(dir, done.undo)
  assert.deepEqual(await snapshot(dir), before)

  const again = await combine(dir, await preview(dir))
  assert.equal(await runChangeAction(dir, { kind: 'push' }), 'Pushed main to origin')
  assert.equal(await onRemote(), await git('rev-parse', 'HEAD'))
  // once pushed there is no undo to offer, and asking for it says why
  assert.equal(await undoable(dir, again.undo), false)
  await assert.rejects(undoMerge(dir, again.undo), /already pushed/)
})

test('a conflict names its files, changes nothing and says what to do next', async () => {
  const { dir, theirs } = await clones()
  await commit(dir, 'mine', { 'shared.txt': 'one\nMINE\nthree\n' })
  await theirs('theirs', { 'shared.txt': 'one\nTHEIRS\nthree\n', 'fine.txt': 'f\n' })
  const before = await snapshot(dir)
  const plan = await preview(dir)
  assert.deepEqual([plan.conflict, plan.conflicts], [true, ['shared.txt']])
  await assert.rejects(combine(dir, plan), (error) =>
    /Nothing was changed\. Ask the agent .* merge origin\/main into main/.test(said(error))
  )
  assert.deepEqual(await snapshot(dir), before)
})

test('nothing combines over uncommitted changes, or once either side moved since the preview', async () => {
  const { dir, git, theirs } = await clones()
  await commit(dir, 'mine', { 'mine.txt': 'm\n' })
  await theirs('theirs', { 'theirs.txt': 't\n' })
  const clean = await preview(dir)

  // an unstaged edit, then a staged one, even of a file the merge does not touch
  await writeFile(join(dir, 'mine.txt'), 'edited\n')
  for (const staged of [false, true]) {
    if (staged) await git('add', 'mine.txt')
    const before = await snapshot(dir)
    assert.match((await preview(dir)).blocked ?? '', /uncommitted changes/)
    await assert.rejects(combine(dir, clean), /uncommitted changes/)
    assert.deepEqual(await snapshot(dir), before)
  }
  await git('commit', '-q', '-m', 'mine moved')
  let before = await snapshot(dir)
  await assert.rejects(combine(dir, clean), (error) => said(error) === t('sync.moved', 'main'))
  assert.deepEqual(await snapshot(dir), before)

  // the remote moves after the preview: it is asked again before anything is combined
  const stale = await preview(dir)
  await theirs('theirs again', { 'more.txt': 'x\n' })
  before = await snapshot(dir)
  await assert.rejects(combine(dir, stale), (error) => said(error) === t('sync.moved', 'origin/main'))
  assert.deepEqual(await snapshot(dir), before)

  // another branch at the very same commit is not the one the preview was about
  const shown = await preview(dir)
  await git('switch', '-q', '-c', 'elsewhere', '--track', 'origin/main')
  await git('merge', '-q', '--ff-only', 'main').catch(() => undefined)
  before = await snapshot(dir)
  await assert.rejects(combine(dir, shown), (error) => said(error) === t('sync.moved', 'main'))
  assert.deepEqual(await snapshot(dir), before)
})

test('an untracked or ignored file the merge would overwrite stops it; any other stays where it is', async () => {
  const { dir, theirs } = await clones({ 'shared.txt': 'one\n', '.gitignore': '.env\n' })
  await commit(dir, 'mine', { 'mine.txt': 'm\n' })
  await writeFile(join(dir, 'loose.txt'), 'mine alone\n')
  await writeFile(join(dir, '.env'), 'SECRET=mine\n')
  // Git itself would overwrite the ignored file without a word
  await theirs('theirs', { '.env': 'SECRET=theirs\n', 'notes.md': 'theirs\n' })
  await writeFile(join(dir, 'notes.md'), 'my notes\n')
  const before = await snapshot(dir)
  const plan = await preview(dir)
  assert.equal(plan.blocked, t('merge.inTheWay', '.env, notes.md'))
  await assert.rejects(combine(dir, plan), (error) => said(error) === plan.blocked)
  assert.deepEqual(await snapshot(dir), before)

  await rename(join(dir, '.env'), join(dir, 'env.backup'))
  await rename(join(dir, 'notes.md'), join(dir, 'my-notes.md'))
  await combine(dir, await preview(dir))
  assert.equal(await readFile(join(dir, 'loose.txt'), 'utf8'), 'mine alone\n')
  assert.equal(await readFile(join(dir, 'my-notes.md'), 'utf8'), 'my notes\n')
  assert.equal(await readFile(join(dir, '.env'), 'utf8'), 'SECRET=theirs\n')
})

test('a checkout that dies halfway leaves the folder exactly as it was', async () => {
  const { dir, git, theirs } = await clones({
    'a.txt': 'a\n',
    'gone/old.txt': 'old\n',
    'm.bin': 'v1\n',
    'z.txt': 'z\n'
  })
  await commit(dir, 'mine', { 'mine.txt': 'm\n' })
  await theirs('theirs', {
    '.gitattributes': '*.bin filter=boom\n',
    'a.txt': 'A\n',
    'gone/old.txt': null,
    'b/new/file.txt': 'new\n',
    'm.bin': 'v2\n',
    'z.txt': 'Z\n'
  })
  await writeFile(join(dir, 'loose.txt'), 'mine alone\n')
  const plan = await preview(dir)
  assert.equal(plan.blocked, null)
  // as Git LFS does when it cannot download a file: the filter fails once Git has written the files before it
  await git('config', 'filter.boom.clean', 'cat')
  await git('config', 'filter.boom.smudge', 'false')
  await git('config', 'filter.boom.required', 'true')
  const before = await snapshot(dir)
  await assert.rejects(combine(dir, plan), (error) => {
    assert.ok(!said(error).includes('could not be put back'), said(error))
    return /external filter/.test(said(error))
  })
  assert.deepEqual(await snapshot(dir), before)

  // merging another branch goes the same way
  await git('branch', 'side', 'origin/main')
  const merge = await planMerge(dir, ['side'])
  await assert.rejects(runMerge(dir, merge.baseHead, [{ branch: 'side', tip: merge.steps[0]!.tip }]), /external filter/)
  assert.deepEqual(await snapshot(dir), before)
})

test('a pull that dies halfway puts back what Git wrote and keeps every uncommitted change', async () => {
  const many = Object.fromEntries(Array.from({ length: MAX_CHANGES + 5 }, (_, i) => [`many/${i}.txt`, `${i}\n`]))
  const { dir, other, git, theirs } = await clones({ 'a.txt': 'a\n', 'm.bin': 'v1\n', 'zz.txt': 'z\n' })
  await mkdir(join(dir, 'many'))
  await Promise.all(Object.entries(many).map(([path, text]) => writeFile(join(dir, path), text)))
  await git('add', '-A')
  await git('commit', '-q', '-m', 'many')
  await git('push', '-q')
  await gitIn(other)('pull', '-q', '--ff-only')
  await theirs('theirs', { '.gitattributes': '*.bin filter=boom\n', 'a.txt': 'A\n', 'm.bin': 'v2\n' })
  await git('config', 'filter.boom.clean', 'cat')
  await git('config', 'filter.boom.smudge', 'false')
  await git('config', 'filter.boom.required', 'true')
  // more changes than the panel lists, zz.txt past the end of its list
  await Promise.all(Object.keys(many).map((path) => rm(join(dir, path))))
  await rm(join(dir, 'zz.txt'))
  assert.equal(
    (await readStatus(dir)).changes.some((change) => change.path === 'zz.txt'),
    false
  )
  const before = await snapshot(dir)
  await assert.rejects(startSync(dir), /external filter/)
  assert.deepEqual(await snapshot(dir), before)

  // the new commits change zz.txt too: deleted here and not committed, it stays deleted
  await theirs('theirs 2', { 'zz.txt': 'Z\n' })
  await assert.rejects(startSync(dir))
  assert.deepEqual(await snapshot(dir), before)
})

test('a hook that refuses to move the branch leaves the folder exactly as it was', async () => {
  const { dir, git, theirs } = await clones({ 'a.txt': 'a\n', 'old.txt': 'old\n' })
  await commit(dir, 'mine', { 'mine.txt': 'm\n' })
  await theirs('theirs', { 'a.txt': 'A\n', 'old.txt': null, 'b/new.txt': 'new\n' })
  const plan = await preview(dir)
  const hook = join(dir, '.git', 'hooks', 'reference-transaction')
  // Git has updated the files and the index by the time it asks
  await writeFile(hook, '#!/bin/sh\n[ "$1" = prepared ] && grep -q refs/heads/main && exit 1\nexit 0\n')
  await chmod(hook, 0o755)
  const before = await snapshot(dir)
  await assert.rejects(combine(dir, plan), (error) => !said(error).includes('could not be put back'))
  assert.deepEqual(await snapshot(dir), before)
  assert.equal(existsSync(join(dir, '.git', 'index.lock')), false)
  await git('status')
})

test('Pull takes the same care as Sync: an ignored file is never overwritten, a failure leaves no trace', async () => {
  const { dir, git, theirs } = await clones({ 'a.txt': 'a\n', '.gitignore': '.env\n', 'm.bin': 'v1\n' })
  const pull = () => runChangeAction(dir, { kind: 'pull' })
  assert.equal(await pull(), 'Pulled origin/main')
  await writeFile(join(dir, '.env'), 'SECRET=mine\n')
  await theirs('theirs', { '.env': 'SECRET=theirs\n', 'a.txt': 'A\n' })
  let before = await snapshot(dir)
  await assert.rejects(pull(), (error) => said(error) === t('merge.inTheWay', '.env'))
  assert.deepEqual(await snapshot(dir), before)
  await rename(join(dir, '.env'), join(dir, '.env.mine'))

  await theirs('theirs 2', { '.gitattributes': '*.bin filter=boom\n', 'm.bin': 'v2\n' })
  await git('config', 'filter.boom.clean', 'cat')
  await git('config', 'filter.boom.smudge', 'false')
  await git('config', 'filter.boom.required', 'true')
  before = await snapshot(dir)
  await assert.rejects(pull(), /^Error: Nothing was changed/)
  assert.deepEqual(await snapshot(dir), before)

  await git('config', 'filter.boom.smudge', 'cat')
  await writeFile(join(dir, 'loose.txt'), 'mine\n')
  assert.equal(await pull(), 'Pulled origin/main')
  assert.deepEqual([(await readStatus(dir)).behind, await readFile(join(dir, 'm.bin'), 'utf8')], [0, 'v2\n'])
})

test('without a branch or an upstream Sync and Pull say so; a first pull into an empty clone works', async () => {
  const { dir, remote, git } = await clones()
  await git('switch', '-q', '--detach')
  await assert.rejects(startSync(dir), (error) => said(error) === t('git.detachedPush'))
  await assert.rejects(runChangeAction(dir, { kind: 'pull' }), (error) => said(error) === t('git.detachedPull'))
  await git('switch', '-q', '-c', 'fresh', '--no-track')
  await assert.rejects(runChangeAction(dir, { kind: 'pull' }), (error) => said(error) === t('git.noUpstream', 'fresh'))
  // with nothing to bring in, Sync publishes the branch
  assert.deepEqual(await startSync(dir), { status: 'done', message: t('git.published', 'fresh', 'origin') })
  assert.equal((await readStatus(dir)).upstream, 'origin/fresh')

  const empty = join(dir, '..', 'empty')
  await run('git', ['init', '-q', '-b', 'main', empty])
  await gitIn(empty)('remote', 'add', 'origin', remote)
  await gitIn(empty)('config', 'branch.main.remote', 'origin')
  await gitIn(empty)('config', 'branch.main.merge', 'refs/heads/main')
  await gitIn(empty)('fetch', '-q')
  assert.equal(await runChangeAction(empty, { kind: 'pull' }), 'Pulled origin/main')
  assert.equal(existsSync(join(empty, 'shared.txt')), true)
})

test('a conflict Git lists no file for is still one, and names the folder it is about', async () => {
  const { dir, theirs } = await clones({ 'old/a.txt': 'a\na\na\n', 'old/b.txt': 'b\nb\nb\n' })
  // moved to two places here, while the other side adds to the folder that is gone
  await commit(dir, 'split', { 'old/a.txt': null, 'old/b.txt': null, 'x/a.txt': 'a\na\na\n', 'y/b.txt': 'b\nb\nb\n' })
  await theirs('theirs', { 'old/c.txt': 'c\n' })
  const before = await snapshot(dir)
  const plan = await preview(dir)
  assert.deepEqual([plan.conflict, plan.conflicts], [true, ['old']])
  await assert.rejects(combine(dir, plan), /Nothing was changed/)
  assert.deepEqual(await snapshot(dir), before)
})

test('with one side moved Sync pushes or fast-forwards; with the remote back in step it waits for Push', async () => {
  const { dir, other, git, theirs, onRemote } = await clones()
  const done = (message: string) => ({ status: 'done', message })
  assert.deepEqual(await startSync(dir), done(t('changes.upToDateWith', 'origin/main')))

  // only the remote moved, which the fetch finds: untracked files and edits elsewhere stay
  const tip = await theirs('theirs', { 'theirs.txt': 't\n' })
  await writeFile(join(dir, 'shared.txt'), 'edited\n')
  assert.deepEqual(await startSync(dir), done('Pulled origin/main'))
  assert.equal(await git('rev-parse', 'HEAD'), tip)
  assert.equal(await readFile(join(dir, 'shared.txt'), 'utf8'), 'edited\n')
  // an edit the new commits would overwrite stops it
  await theirs('theirs 2', { 'shared.txt': 'theirs\n' })
  let before = await snapshot(dir)
  await assert.rejects(startSync(dir), (error) => said(error).startsWith(t('git.explainLocalChanges')))
  assert.deepEqual(await snapshot(dir), before)
  // even the very edit the commit makes is the user's until they say otherwise
  await writeFile(join(dir, 'shared.txt'), 'theirs\n')
  before = await snapshot(dir)
  await startSync(dir).catch(() => undefined)
  assert.equal(await readFile(join(dir, 'shared.txt'), 'utf8'), 'theirs\n')
  await git('checkout', '-q', '--', 'shared.txt')
  await startSync(dir)

  // only this side moved: Sync is a push
  const mine = await commit(dir, 'mine', { 'mine.txt': 'm\n' })
  assert.deepEqual(await startSync(dir), done('Pushed main to origin'))
  assert.equal(await onRemote(), mine)

  // both had moved, but the remote took its commit back meanwhile: the click asked to look, not to push
  await gitIn(other)('pull', '-q', '--ff-only')
  await theirs('withdrawn', { 'w.txt': 'w\n' })
  await commit(dir, 'mine 2', { 'mine.txt': 'm2\n' })
  await git('fetch', '-q')
  await gitIn(other)('push', '-q', '--force', 'origin', `${mine}:main`)
  assert.deepEqual(await startSync(dir), done(t('sync.nothingNew', 'origin/main')))
  assert.equal(await onRemote(), mine)
})
