import { assert, test } from 'orca/testing'
import type { ChangeTarget } from '../protocol.ts'
import { defaultTarget, newest, rankTargets, targetDescriber } from './targets.ts'

const target = (overrides: Partial<ChangeTarget>): ChangeTarget => ({
  dir: '/crm',
  project: 'crm',
  branch: 'main',
  name: 'crm',
  changes: 0,
  changedAt: null,
  focused: false,
  main: false,
  ...overrides
})

test('the most recently changed worktree comes first, an unreadable one last', () => {
  const rows = [
    target({ dir: '/old', changedAt: 1 }),
    target({ dir: '/broken', changes: null }),
    target({ dir: '/new', changedAt: 5 })
  ]
  assert.deepEqual(
    rankTargets(rows).map((row) => row.dir),
    ['/new', '/old', '/broken']
  )
  assert.equal(newest([null, 3, 7, null]), 7)
  assert.equal(newest([null]), null)
})

test('the focused worktree is shown first, else the newest with changes, else the main checkout', () => {
  const rows = [
    target({ dir: '/a', changes: 0 }),
    target({ dir: '/b', changes: 2 }),
    target({ dir: '/c', focused: true })
  ]
  assert.equal(defaultTarget(rows, '/crm'), '/c')
  assert.equal(defaultTarget(rows.slice(0, 2), '/crm'), '/b')
  assert.equal(defaultTarget(rows.slice(0, 1), '/crm'), '/crm')
  assert.equal(defaultTarget([], null), null)
})

test('each candidate is described once in a few seconds, and ranked', async () => {
  const reads: string[] = []
  const describe = targetDescriber(async (dir) => {
    reads.push(dir)
    return { branch: dir.slice(1), changes: dir === '/b' ? 1 : 0, changedAt: dir === '/b' ? 10 : 5 }
  })
  const candidates = [
    { dir: '/a', key: '/a', name: 'a', project: 'crm', focused: false, main: true },
    { dir: '/b', key: '/b', name: 'b', project: 'crm', focused: false, main: false }
  ]
  const first = await describe(candidates, '/a')
  assert.deepEqual(
    first.targets.map((row) => row.dir),
    ['/b', '/a']
  )
  assert.equal(first.selected, '/b')
  await describe(candidates, '/a')
  assert.deepEqual(reads.sort(), ['/a', '/b'])
})

test("a focused bot chat's worker's worktree is shown first, unless a worktree itself is focused", () => {
  const rows = [target({ dir: '/changed', changes: 3 }), target({ dir: '/worker', changes: 0 })]
  assert.equal(defaultTarget(rows, '/main', '/worker'), '/worker')
  assert.equal(defaultTarget(rows, '/main', null), '/changed')
  // a preferred folder that is no candidate is ignored
  assert.equal(defaultTarget(rows, '/main', '/gone'), '/changed')
  assert.equal(defaultTarget([...rows, target({ dir: '/here', focused: true })], '/main', '/worker'), '/here')
})
