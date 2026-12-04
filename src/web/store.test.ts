import { assert, test } from 'orca/testing'
import type { PullRequest, WorkspaceRef } from '../protocol'

// store.ts reads the frame's global `orca` when it loads
const sent: { name: string; input: unknown }[] = []
const offline = () => Promise.reject(new Error('offline'))
let answer: (name: string) => Promise<unknown> = offline
;(globalThis as { orca?: unknown }).orca = {
  plugin: {
    request: (name: string, input: unknown) => {
      sent.push({ name, input })
      return answer(name)
    }
  }
}
const {
  actOnChanges,
  askedKeys,
  changeCount,
  check,
  getState,
  isRemoving,
  loadChanges,
  openLightbox,
  removeWorkspace,
  sameWorkspace,
  setCommitMessage,
  setState,
  setWorkspace,
  showChanges,
  toggleChange
} = await import('./store')

const main = (...terminalIds: string[]): WorkspaceRef => ({
  id: null,
  branch: 'main',
  displayName: 'main',
  terminalIds
})

test("two repositories' main checkouts are different worktrees", () => {
  assert.equal(sameWorkspace(main('term_a'), main('term_b')), false)
})

test('a terminal opening or closing keeps the same worktree', () => {
  assert.equal(sameWorkspace(main('term_a'), main('term_a', 'term_c')), true)
  assert.equal(sameWorkspace(main('term_a', 'term_c'), main('term_c')), true)
})

test('another branch or name is another worktree', () => {
  assert.equal(sameWorkspace(main('term_a'), { ...main('term_a'), branch: 'feat/x' }), false)
  assert.equal(sameWorkspace(null, null), true)
  assert.equal(sameWorkspace(null, main()), false)
})

test('moving to another worktree closes the open images, a terminal opening does not', () => {
  setWorkspace(main('term_a'))
  openLightbox(['a.png'], 0)
  setWorkspace(main('term_a', 'term_c'))
  assert.notEqual(getState().lightbox, null)
  setWorkspace(main('term_b'))
  assert.equal(getState().lightbox, null)
})

test('a regular probe carries no undefined field: Orca refuses that input', async () => {
  setWorkspace(main('term_d'))
  sent.length = 0
  await check(false)
  const probe = sent.find((call) => call.name === 'pr.probe')
  assert.ok(probe)
  assert.equal(Object.values(probe.input as object).includes(undefined), false)
})

test('a failed removal frees its workspace and names it, wherever the focus went', async () => {
  const going = main('term_e')
  setWorkspace(going)
  const removal = removeWorkspace()
  assert.equal(isRemoving(going), true)
  setWorkspace({ id: null, branch: 'other', displayName: 'other', terminalIds: ['term_f'] })
  assert.equal(isRemoving(getState().workspace), false)
  await removal
  assert.equal(isRemoving(going), false)
  assert.ok(getState().notice?.text.includes(going.displayName))
})

test('a row shows the latest waiting question that names it, and none follows to another worktree', () => {
  const item = {
    kind: 'pr',
    repo: 'Acme/App',
    number: 13,
    title: 'x',
    state: 'OPEN',
    isDraft: false,
    stateReason: null
  }
  setWorkspace(main('term_e'))
  setState({
    questions: [
      {
        terminalId: 'term_e',
        askedAt: 2,
        text: 'Merge #13 now?',
        items: [{ ...item, kind: 'pr', state: 'OPEN' }]
      },
      {
        terminalId: 'term_f',
        askedAt: 1,
        text: 'Close #13?',
        items: [{ ...item, kind: 'pr', state: 'OPEN' }]
      }
    ]
  })
  assert.equal(askedKeys().get('acme/app#13')?.text, 'Merge #13 now?')
  setWorkspace(main('term_g'))
  assert.equal(askedKeys().size, 0)
})

/** Opens a picked PR whose worker cache holds a page at `cached`, while the probe reads `current`. */
async function pick(cached: string, current: string): Promise<number> {
  const page = (fingerprint: string) => ({
    pr: { repo: 'Acme/App', number: 7, title: fingerprint } as PullRequest,
    fingerprint
  })
  const pages = [page(cached), page(current)]
  answer = (name) => {
    if (name === 'pr.get') return Promise.resolve(pages.shift())
    if (name === 'pr.probe') {
      return Promise.resolve({
        status: 'found',
        repo: 'Acme/App',
        number: 7,
        fingerprint: current,
        nextCheckMs: 5_000,
        checkedAt: 0
      })
    }
    return offline()
  }
  setWorkspace(main(`term_${cached}_${current}`))
  setState({ view: { kind: 'pr', repo: 'Acme/App', number: 7 } })
  sent.length = 0
  await check(true)
  answer = offline
  return sent.filter((call) => call.name === 'pr.get').length
}

test('a picked PR whose cached page predates its probe is fetched again', async () => {
  assert.equal(await pick('before-comment', 'after-comment'), 2)
  assert.equal(getState().pr?.title, 'after-comment')
})

test('a picked PR whose cached page is current is fetched once', async () => {
  assert.equal(await pick('same', 'same'), 1)
  assert.equal(getState().pr?.title, 'same')
})

const tree = (paths: string[]) => ({
  status: 'ready',
  dir: '/repo',
  botProject: null,
  branch: 'feat/x',
  head: 'abc1234',
  upstream: null,
  ahead: 0,
  behind: 0,
  unborn: false,
  pushRemote: 'origin',
  changes: paths.map((path) => ({ area: 'unstaged', path, from: null, status: 'M' })),
  truncated: false,
  checkedAt: 0
})

test('the Changes view follows the focus to another workspace and forgets the last one', async () => {
  answer = (name) => (name === 'changes.get' ? Promise.resolve(tree(['a.ts', 'b.ts'])) : offline())
  setWorkspace(main('term_changes_a'))
  showChanges()
  await loadChanges()
  assert.equal(changeCount(), 2)
  toggleChange('unstaged', 'a.ts')
  assert.deepEqual(getState().openChanges, ['unstaged:a.ts'])
  setCommitMessage('wip')
  setWorkspace(main('term_changes_b'))
  assert.equal(getState().view.kind, 'changes')
  assert.deepEqual([getState().changes, getState().openChanges, getState().commitMessage], [null, [], ''])
  answer = offline
})

test('a diff whose change was committed meanwhile closes with the next read', async () => {
  answer = (name) => (name === 'changes.get' ? Promise.resolve(tree(['a.ts'])) : offline())
  setWorkspace(main('term_changes_c'))
  await loadChanges()
  toggleChange('unstaged', 'a.ts')
  answer = (name) => (name === 'changes.get' ? Promise.resolve(tree([])) : offline())
  await loadChanges()
  assert.deepEqual([getState().openChanges, changeCount()], [[], 0])
  answer = offline
})

test('a refused Git write shows why and leaves the commit message', async () => {
  answer = (name) =>
    name === 'changes.action'
      ? Promise.reject(new Error('Push rejected: [rejected] main -> main (fetch first)'))
      : name === 'changes.get'
        ? Promise.resolve(tree([]))
        : offline()
  setWorkspace(main('term_changes_d'))
  setCommitMessage('keep me')
  assert.equal(await actOnChanges('Pushing', { kind: 'push' }), false)
  assert.equal(getState().notice?.text, 'Push rejected: [rejected] main -> main (fetch first)')
  assert.deepEqual([getState().commitMessage, getState().busy], ['keep me', null])
  answer = offline
})
