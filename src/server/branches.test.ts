import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import {
  branchDetail,
  branchFileDiff,
  branchOverview,
  branchWorktreeDiff,
  parseLeftRight,
  parseMergeTree,
  parseRefs,
  planMerge,
  runMerge,
  undoable,
  undoMerge
} from './branches.ts'
import { run } from './exec.ts'

test('the refs, counts and merge-tree output are read field by field', () => {
  const refs = parseRefs(
    ['feat/a\x1fabc\x1f2026-12-01T10:00:00+00:00\x1fadd a\x1fC:/wt/a', 'old\x1fdef\x1f\x1fold\x1f', ''].join('\n')
  )
  assert.deepEqual(refs, [
    { name: 'feat/a', tip: 'abc', date: '2026-12-01T10:00:00+00:00', subject: 'add a', worktree: 'C:/wt/a' },
    { name: 'old', tip: 'def', date: null, subject: 'old', worktree: null }
  ])
  assert.deepEqual(parseLeftRight('2\t5\n'), { left: 2, right: 5 })
  const tree = 'a'.repeat(40)
  assert.deepEqual(parseMergeTree(`${tree}\0`), { tree, conflicts: [], clean: true })
  assert.deepEqual(parseMergeTree(`${tree}\0f.txt\0g.txt\0\x001\0f.txt\0Auto-merging f.txt\n\0`), {
    tree,
    conflicts: ['f.txt', 'g.txt'],
    clean: false
  })
  // a conflict that lists no file is still one, named from what Git says of it
  const messages = ['1', 'a', 'Auto-merging', 'a', '2', 'old', 'new', 'CONFLICT (directory rename split)', 'split']
  assert.deepEqual(parseMergeTree([tree, '', ...messages, ''].join(String.fromCharCode(0))), {
    tree,
    conflicts: ['old', 'new'],
    clean: false
  })
})

const lookups = { ownerOf: async () => null, nameOf: async (dir: string) => `wt:${dir.length > 0}` }

/** A throwaway repository: main, a branch that merges cleanly, one that conflicts, one already merged, and a worktree with uncommitted work. */
async function project() {
  const dir = await mkdtemp(join(tmpdir(), 'orca-gw-branches-'))
  const git = (...args: string[]) => run('git', ['-C', dir, ...args])
  await git('init', '-q', '-b', 'main')
  await git('config', 'user.name', 'Test')
  await git('config', 'user.email', 'test@example.com')
  await git('config', 'core.autocrlf', 'false')
  await writeFile(join(dir, 'shared.txt'), 'one\ntwo\n')
  await git('add', '.')
  await git('commit', '-q', '-m', 'first')
  await git('branch', 'merged-already')
  // clean: adds a file
  await git('switch', '-q', '-c', 'feat/clean')
  await writeFile(join(dir, 'clean.txt'), 'a\nb\nc\n')
  await git('add', '.')
  await git('commit', '-q', '-m', 'add clean')
  // clashing: changes the line main changes too
  await git('switch', '-q', '-c', 'feat/clash', 'main')
  await writeFile(join(dir, 'shared.txt'), 'one\nTHEIRS\n')
  await git('commit', '-q', '-am', 'theirs')
  await git('switch', '-q', 'main')
  await writeFile(join(dir, 'shared.txt'), 'one\nOURS\n')
  await git('commit', '-q', '-am', 'ours')
  // a worker's worktree on its own branch, with work not committed yet
  const worktree = await mkdtemp(join(tmpdir(), 'orca-gw-worker-'))
  await git('worktree', 'add', '-q', '-b', 'feat/worker', worktree, 'main')
  await run('git', ['-C', worktree, 'config', 'core.autocrlf', 'false'])
  await writeFile(join(worktree, 'worker.txt'), 'w1\n')
  await run('git', ['-C', worktree, 'add', '.'])
  await run('git', ['-C', worktree, '-c', 'user.name=W', '-c', 'user.email=w@e', 'commit', '-q', '-m', 'worker'])
  await writeFile(join(worktree, 'draft.txt'), 'not yet\n')
  return { dir, git, worktree }
}

test('every other branch is compared with the base, its worktree’s uncommitted work counted apart', async () => {
  const { dir, worktree } = await project()
  const overview = await branchOverview(dir, lookups)
  assert.equal(overview.base, 'main')
  const byName = Object.fromEntries(overview.branches.map((branch) => [branch.name, branch]))
  assert.deepEqual(Object.keys(byName).sort(), ['feat/clash', 'feat/clean', 'feat/worker'])
  // a branch with nothing left to bring is counted, not listed
  assert.equal(overview.merged, 1)
  assert.deepEqual([byName['feat/clean']!.ahead, byName['feat/clean']!.behind], [1, 1])
  assert.deepEqual([byName['feat/clean']!.added, byName['feat/clean']!.removed, byName['feat/clean']!.files], [3, 0, 1])
  assert.equal(byName['feat/clean']!.worktree, null)
  assert.equal(byName['feat/worker']!.worktree?.changes, 1)
  assert.deepEqual([byName['feat/worker']!.worktree?.added, byName['feat/worker']!.worktree?.removed], [1, 0])

  const detail = await branchDetail(dir, 'feat/worker')
  assert.deepEqual(
    detail.commits.map((commit) => [commit.subject, commit.added, commit.files]),
    [['worker', 1, 1]]
  )
  assert.deepEqual(
    detail.files.map((file) => [file.path, file.added]),
    [['worker.txt', 1]]
  )
  assert.deepEqual(
    detail.uncommitted?.map((change) => [change.area, change.path, change.added]),
    [['untracked', 'draft.txt', 1]]
  )
  assert.match((await branchFileDiff(dir, 'feat/clean', 'clean.txt')).patch ?? '', /\+a\n\+b\n\+c/)
  assert.match((await branchWorktreeDiff(dir, 'feat/worker', 'untracked', 'draft.txt')).patch ?? '', /\+not yet/)
  // only what the branch changed, and only local branches
  await assert.rejects(branchFileDiff(dir, 'feat/clean', 'shared.txt'), /no such change/)
  await assert.rejects(branchDetail(dir, '--all'), /no local branch/)
  void worktree
})

test('the preview finds the conflict first; the merge skips it, merges the rest in one step and is undone in one', async () => {
  const { dir, git } = await project()
  const head = (await git('rev-parse', 'HEAD')).trim()
  const plan = await planMerge(dir, ['feat/clean', 'feat/clash', 'merged-already', 'feat/worker'])
  assert.deepEqual(
    plan.steps.map((step) => [step.branch, step.outcome]),
    [
      ['feat/clean', 'merge'],
      ['feat/clash', 'conflict'],
      ['merged-already', 'merged'],
      ['feat/worker', 'merge']
    ]
  )
  assert.deepEqual(plan.steps[1]!.conflicts, ['shared.txt'])
  assert.deepEqual(
    plan.steps[0]!.files.map((file) => [file.path, file.added]),
    [['clean.txt', 3]]
  )
  // the worker's draft is named apart and never merged
  assert.deepEqual(
    plan.uncommitted.map((each) => [each.branch, each.changes]),
    [['feat/worker', 1]]
  )
  assert.equal(plan.blocked, null)
  // the dry run wrote no ref and touched no file
  assert.equal((await git('rev-parse', 'HEAD')).trim(), head)
  assert.equal((await git('status', '--porcelain')).trim(), '')

  const tips = plan.steps.map((step) => ({ branch: step.branch, tip: step.tip }))
  const done = await runMerge(dir, plan.baseHead, tips)
  assert.match(done.message, /feat\/clean and feat\/worker into main; left out feat\/clash/)
  assert.equal(await readFile(join(dir, 'clean.txt'), 'utf8'), 'a\nb\nc\n')
  assert.equal(await readFile(join(dir, 'worker.txt'), 'utf8'), 'w1\n')
  assert.equal(await readFile(join(dir, 'shared.txt'), 'utf8'), 'one\nOURS\n')
  const subjects = (await git('log', '--format=%s', '-3')).trim().split('\n')
  assert.deepEqual(subjects.slice(0, 2), ["Merge branch 'feat/worker'", "Merge branch 'feat/clean'"])
  // nothing of the worktree's uncommitted work came along
  await assert.rejects(readFile(join(dir, 'draft.txt'), 'utf8'))

  // a preview made before the merge is refused now: main moved
  await assert.rejects(runMerge(dir, plan.baseHead, tips), /moved since the preview/)

  assert.equal(await undoable(dir, done.undo), true)
  assert.match(await undoMerge(dir, done.undo!), /back where it was/)
  assert.equal((await git('rev-parse', 'HEAD')).trim(), head)
  await assert.rejects(readFile(join(dir, 'clean.txt'), 'utf8'))
  assert.equal(await undoable(dir, done.undo), false)
})

test('a file Git does not track stops the merge that would overwrite it, in the preview and after', async () => {
  const { dir, git } = await project()
  await writeFile(join(dir, '.git', 'info', 'exclude'), 'clean.txt\n')
  const free = await planMerge(dir, ['feat/clean'])
  assert.equal(free.blocked, null)
  await writeFile(join(dir, 'clean.txt'), 'mine, and ignored\n')
  const head = (await git('rev-parse', 'HEAD')).trim()
  assert.match((await planMerge(dir, ['feat/clean'])).blocked ?? '', /would overwrite them: clean\.txt/)
  await assert.rejects(
    runMerge(dir, free.baseHead, [{ branch: 'feat/clean', tip: free.steps[0]!.tip }]),
    /would overwrite them: clean\.txt/
  )
  assert.equal(await readFile(join(dir, 'clean.txt'), 'utf8'), 'mine, and ignored\n')
  assert.equal((await git('rev-parse', 'HEAD')).trim(), head)
})

test('a base with uncommitted changes takes no merge, and a pushed merge is not undone', async () => {
  const { dir, git } = await project()
  await writeFile(join(dir, 'shared.txt'), 'dirty\n')
  const plan = await planMerge(dir, ['feat/clean'])
  assert.match(plan.blocked ?? '', /uncommitted changes/)
  await assert.rejects(runMerge(dir, plan.baseHead, [{ branch: 'feat/clean', tip: plan.steps[0]!.tip }]), /uncommitted/)
  await git('checkout', '--', 'shared.txt')

  const remote = await mkdtemp(join(tmpdir(), 'orca-gw-remote-'))
  await run('git', ['-C', remote, 'init', '-q', '--bare'])
  await git('remote', 'add', 'origin', remote)
  const ready = await planMerge(dir, ['feat/clean'])
  const done = await runMerge(dir, ready.baseHead, [{ branch: 'feat/clean', tip: ready.steps[0]!.tip }])
  await git('push', '-q', 'origin', 'main')
  await assert.rejects(undoMerge(dir, done.undo!), /already pushed/)
})
