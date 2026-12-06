import { mkdir, mkdtemp, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import type { WorkingChange, WorkingTree } from '../protocol.ts'
import { workingTree } from './changes.ts'
import { run } from './exec.ts'
import { editedPaths, withOverlaps } from './overlap.ts'
import { targetDescriber } from './targets.ts'
import type { Candidate } from './workspace.ts'

const change = (path: string, extra: Partial<WorkingChange> = {}): WorkingChange => ({
  area: 'unstaged',
  path,
  from: null,
  status: 'M',
  ...extra
})

test('a rename edits both its names, a nested checkout none, and no worktree is read past the cap', () => {
  const rows = [
    change('a.ts'),
    change('new.ts', { area: 'staged', status: 'R', from: 'old.ts' }),
    change('copy.ts', { area: 'staged', status: 'C', from: 'source.ts' }),
    change('siren/', { area: 'untracked', status: '?' }),
    change('vendor', { area: 'staged', status: 'A', nested: { kind: 'repo', files: 3 } })
  ]
  assert.deepEqual([...editedPaths(rows)], ['a.ts', 'new.ts', 'old.ts', 'copy.ts'])
  assert.equal(editedPaths(rows, 2).size, 2)
})

test('rows name the worktrees by place; without an overlap nothing is added', () => {
  const tree = { changes: [change('a.ts'), change('b.ts'), change('c.ts')] } as WorkingTree
  const edits = (repo: string | null, ...paths: string[]) => ({ repo, paths: new Set(paths) })
  const here = edits('/crm/.git', 'a.ts')
  const peers = [
    { dir: '/wt/siren', name: 'siren', edits: edits('/crm/.git', 'b.ts') },
    { dir: '/wt/barb', name: 'barb', edits: edits('/crm/.git', 'a.ts', 'b.ts') },
    { dir: '/docs', name: 'docs', edits: edits('/docs/.git', 'a.ts', 'b.ts', 'c.ts') },
    { dir: '/gone', name: 'gone', edits: null }
  ]
  const marked = withOverlaps(tree, here, peers)
  assert.deepEqual(
    marked.changes.map((row) => row.alsoIn?.map((place) => marked.alsoIn![place]!.name)),
    [['barb'], ['siren', 'barb'], undefined]
  )
  assert.deepEqual(marked.alsoIn?.map((each) => each.dir).sort(), ['/wt/barb', '/wt/siren'])
  assert.equal(withOverlaps(tree, here, peers.slice(2)), tree)
  // a folder whose repository is not known is compared with nothing
  assert.equal(withOverlaps(tree, null, peers), tree)
  assert.equal(withOverlaps(tree, edits(null), [{ dir: '/x', name: 'x', edits: edits(null, 'a.ts') }]), tree)
})

test('only uncommitted edits of the same file in a worktree of the same repository are marked', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-gw-overlap-'))
  const git = (dir: string, ...args: string[]) => run('git', ['-C', dir, ...args])
  const repository = async (name: string) => {
    const dir = join(root, name)
    await mkdir(dir)
    await git(dir, 'init', '-q', '-b', 'main')
    await git(dir, 'config', 'user.name', 'Test')
    await git(dir, 'config', 'user.email', 'test@example.com')
    await git(dir, 'config', 'core.autocrlf', 'false')
    for (const file of ['shared.ts', 'calm.ts', 'moved.ts']) await writeFile(join(dir, file), 'one\ntwo\n')
    await git(dir, 'add', '.')
    await git(dir, 'commit', '-q', '-m', 'first')
    return dir
  }
  const crm = await repository('crm')
  const other = await repository('other')
  // a worktree beside the checkout and one inside it, as Orca keeps some
  const siren = join(root, 'siren')
  const barb = join(crm, 'barb')
  await git(crm, 'worktree', 'add', '-q', '-b', 'siren', siren)
  await git(crm, 'worktree', 'add', '-q', '-b', 'barb', barb)

  for (const dir of [crm, siren, other]) await writeFile(join(dir, 'shared.ts'), `edited in ${dir}\n`)
  // committed work is not compared, only what is uncommitted
  await writeFile(join(barb, 'shared.ts'), 'committed\n')
  await git(barb, 'commit', '-q', '-am', 'barb')
  await writeFile(join(crm, 'calm.ts'), 'only here\n')
  // a new file both made, and one renamed here that the other edits under its old name
  for (const dir of [crm, barb]) await writeFile(join(dir, 'fresh.ts'), 'new\n')
  await rename(join(crm, 'moved.ts'), join(crm, 'renamed.ts'))
  await git(crm, 'add', 'moved.ts', 'renamed.ts')
  await writeFile(join(siren, 'moved.ts'), 'edited\n')

  const candidate = (dir: string, name: string): Candidate => ({
    dir,
    key: dir,
    name,
    project: 'crm',
    focused: false,
    main: false
  })
  const all = [candidate(crm, 'crm'), candidate(siren, 'siren'), candidate(barb, 'barb'), candidate(other, 'other')]
  const describe = targetDescriber()
  const marks = async (shown: Candidate) => {
    const tree = withOverlaps(
      await workingTree(shown.dir, 'crm'),
      describe.editsIn(shown.dir),
      all.filter((each) => each !== shown).map(({ dir, name }) => ({ dir, name, edits: describe.editsIn(dir) }))
    )
    return Object.fromEntries(
      tree.changes.flatMap((row) =>
        row.alsoIn ? [[row.path, row.alsoIn.map((place) => tree.alsoIn![place]!.name)]] : []
      )
    )
  }
  // nothing is read for this on its own: before the picker has described the worktrees there is no mark
  assert.deepEqual(await marks(all[0]!), {})
  const { targets } = await describe(all, crm)
  // what each worktree changed stays with the worker
  assert.ok(targets.every((target) => !('edits' in target)))
  assert.deepEqual(await marks(all[0]!), { 'shared.ts': ['siren'], 'fresh.ts': ['barb'], 'renamed.ts': ['siren'] })
  assert.deepEqual(await marks(all[1]!), { 'shared.ts': ['crm'], 'moved.ts': ['crm'] })
  // the same file name in another repository is another file
  assert.deepEqual(await marks(all[3]!), {})
})
