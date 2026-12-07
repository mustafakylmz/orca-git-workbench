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
  botRepos,
  changeCount,
  STAGE_QUIETLY_FILES,
  STAGE_QUIETLY_LINES,
  stagePlan,
  focusedChatOf,
  mergeRecipients,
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
  primaryAction,
  primaryExplain,
  cleanHint,
  joinPages,
  toggleSection,
  matchesQuery,
  newBranchName,
  stepPick,
  togglePicker,
  toggleBranchMenu,
  closePickers,
  loadTargets,
  sameDir,
  worktreeLabel,
  fileList,
  switchTo,
  dismissSwitchNotice,
  startSync,
  confirmSync,
  cancelSync,
  branchShowsFiles,
  commitShowsFiles,
  diffKey,
  showDiff,
  toggleBranch,
  toggleCommit,
  openStash,
  toggleStash,
  FILTER_PAST,
  isFiltering,
  offersFilter,
  setChangeFilter,
  shownChanges,
  byAge,
  changeKey,
  restoreNewestFirst,
  setNewestFirst,
  agentAt,
  agentMoved,
  editFix,
  fixRecipient,
  sendFix,
  askedAgent,
  editAsk,
  needsAnswer,
  openAsk,
  sendAsk,
  closePull,
  createPull,
  editPull,
  loadPullOffer,
  setListKind,
  showList,
  planPull,
  askRemoval,
  closeRemoval,
  confirmRemoval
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
  // removing a worktree is offered from its pull request's page
  setState({ view: { kind: 'workspace' } })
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
  setCommitMessage('wip')
  setState({ selectedBranches: ['feat/a'], mergePlan: 'loading' })
  setWorkspace(main('term_changes_b'))
  assert.equal(getState().view.kind, 'changes')
  assert.deepEqual(
    [getState().changes, getState().commitMessage, getState().selectedBranches, getState().mergePlan],
    [null, '', [], null]
  )
  answer = offline
})

test('a committed change leaves the count with the next read', async () => {
  answer = (name) => (name === 'changes.get' ? Promise.resolve(tree(['a.ts'])) : offline())
  setWorkspace(main('term_changes_c'))
  await loadChanges()
  assert.equal(changeCount(), 1)
  answer = (name) => (name === 'changes.get' ? Promise.resolve(tree([])) : offline())
  await loadChanges()
  assert.equal(changeCount(), 0)
  answer = offline
})

test('the Changes sections fold, the other branches shut until opened', () => {
  assert.equal(getState().collapsed.includes('branches'), true)
  toggleSection('branches')
  assert.equal(getState().collapsed.includes('branches'), false)
  toggleSection('branches')
  assert.equal(getState().collapsed.includes('branches'), true)
})

test('Stage all leaves nested checkouts out and asks first when the set is large or surprising', () => {
  const row = (path: string, extra: Record<string, unknown> = {}) =>
    ({ area: 'untracked', path, from: null, status: '?', added: 10, removed: 0, ...extra }) as const
  const small = stagePlan([
    row('a.txt'),
    { ...row('b.txt'), area: 'unstaged', status: 'M' },
    { ...row('c'), area: 'staged' }
  ])
  assert.deepEqual([small.paths, small.files, small.added, small.confirm], [['a.txt', 'b.txt'], 2, 20, false])

  const nested = stagePlan([row('a.txt'), row('wt/', { nested: { kind: 'worktree', files: 400 }, added: undefined })])
  assert.deepEqual([nested.paths, nested.leftOut, nested.confirm], [['a.txt'], ['wt/'], true])

  const many = stagePlan(
    Array.from({ length: STAGE_QUIETLY_FILES + 1 }, (_, i) => row(`gen/${i}.txt`, { folder: 'gen/', added: 1 }))
  )
  assert.deepEqual([many.files, many.folders, many.confirm], [51, [{ path: 'gen/', files: 51 }], true])

  const long = stagePlan([row('big.txt', { added: STAGE_QUIETLY_LINES + 1 })])
  assert.equal(long.confirm, true)
})

test("the commit box's main button does what comes next, as Orca's Source Control picks it", () => {
  const base = { ...tree([]), branch: 'main', upstream: 'origin/main', changes: [] } as unknown as Parameters<
    typeof primaryAction
  >[0]
  const change = (area: string, path: string) => ({ area, path, from: null, status: 'M' })
  const withChanges = (...changes: ReturnType<typeof change>[]) => ({ ...base, changes }) as typeof base
  assert.deepEqual(primaryAction(withChanges(change('staged', 'a'), change('unstaged', 'b')), false), {
    kind: 'commit',
    count: 1
  })
  assert.deepEqual(primaryAction(withChanges(change('unstaged', 'a'), change('untracked', 'b')), false), {
    kind: 'stageAll',
    count: 2
  })
  assert.deepEqual(primaryAction(withChanges(change('unstaged', 'a')), true), { kind: 'amend' })
  // a nested checkout is no file to stage: with nothing else, Stage all is not offered
  const nested = { ...change('untracked', 'wt/'), nested: { kind: 'worktree' as const, files: 9 } }
  assert.deepEqual(primaryAction(withChanges(change('untracked', 'b'), nested), false), { kind: 'stageAll', count: 1 })
  assert.deepEqual(primaryAction(withChanges(nested), false), { kind: 'none' })
  assert.deepEqual(primaryAction({ ...base, ahead: 2 }, false), { kind: 'push', count: 2 })
  assert.deepEqual(primaryAction({ ...base, behind: 3 }, false), { kind: 'pull', count: 3 })
  assert.deepEqual(primaryAction({ ...base, ahead: 1, behind: 1 }, false), { kind: 'sync' })
  assert.deepEqual(primaryAction({ ...base, upstream: null, pushRemote: 'origin' }, false), {
    kind: 'publish',
    remote: 'origin'
  })
  assert.deepEqual(primaryAction(base, false), { kind: 'none' })
})

test('a clean worktree says what comes next, and the main button says what it will do', () => {
  const base = { ...tree([]), branch: 'main', upstream: 'origin/main', changes: [] } as unknown as Parameters<
    typeof cleanHint
  >[0]
  assert.match(cleanHint(base), /matches origin\/main/)
  assert.match(cleanHint({ ...base, ahead: 2 }), /2 commits are not on origin\/main yet: Push/)
  assert.match(cleanHint({ ...base, behind: 1 }), /origin\/main has 1 new commit: Pull/)
  assert.match(cleanHint({ ...base, ahead: 1, behind: 3 }), /Sync/)
  assert.match(cleanHint({ ...base, upstream: null, pushRemote: 'origin' }), /main is not on origin yet: Publish/)
  assert.match(primaryExplain({ kind: 'commit', count: 3 }, base), /3 staged files as a new commit on main/)
  assert.match(primaryExplain({ kind: 'push', count: 1 }, base), /1 commit to origin\/main/)
})

test('Sync shows what is new, combines only once confirmed, and any other write closes the preview', async () => {
  const plan = {
    base: 'main',
    baseHead: 'a1',
    upstream: 'origin/main',
    tip: 'b2',
    mine: 3,
    theirs: 2,
    files: [{ path: 'a.ts', from: null, status: 'M' }],
    fileCount: 1,
    conflict: false,
    conflicts: [],
    blocked: null as string | null
  }
  const undo = { base: 'main', before: 'a1', after: 'c3', merged: ['origin/main'], at: 1 }
  let started: () => Promise<unknown> = () => Promise.resolve({ status: 'preview', plan })
  let combined: () => Promise<unknown> = () => Promise.resolve({ undo })
  answer = (name) =>
    name === 'sync.start'
      ? started()
      : name === 'sync.combine'
        ? combined()
        : name === 'changes.get'
          ? Promise.resolve(tree([]))
          : name === 'merge.undo'
            ? Promise.resolve({ message: null, undo })
            : name === 'changes.action'
              ? Promise.resolve({ message: 'ok' })
              : offline()
  const names = () => sent.map((each) => each.name)
  setWorkspace(main('term_sync'))
  await loadChanges()

  sent.length = 0
  await startSync()
  assert.deepEqual([getState().syncPlan, getState().busy, getState().notice], [plan, null, null])
  assert.ok(!names().includes('sync.combine'))
  cancelSync()
  assert.equal(await confirmSync(), false)
  assert.ok(!names().includes('sync.combine'))

  // the worker gets what was previewed, to refuse it if anything moved; nothing is pushed
  await startSync()
  sent.length = 0
  assert.equal(await confirmSync(), true)
  assert.deepEqual((sent.find((each) => each.name === 'sync.combine')!.input as { plan: unknown }).plan, {
    base: 'main',
    baseHead: 'a1',
    upstream: 'origin/main',
    tip: 'b2'
  })
  assert.ok(!names().includes('changes.action'))
  assert.deepEqual([getState().syncPlan, getState().mergeUndo, getState().notice], [null, undo, null])

  // a refusal says why and closes the preview it was about
  combined = () => Promise.reject(new Error('origin/main changed since the preview'))
  await startSync()
  assert.equal(await confirmSync(), false)
  assert.deepEqual(getState().notice, { tone: 'danger', text: 'origin/main changed since the preview' })
  assert.deepEqual([getState().syncPlan, getState().busy], [null, null])

  // what is blocked or conflicts is never sent
  for (const stop of [{ blocked: 'commit first' }, { conflict: true, conflicts: ['a.ts'] }]) {
    started = () => Promise.resolve({ status: 'preview', plan: { ...plan, ...stop } })
    await startSync()
    sent.length = 0
    assert.equal(await confirmSync(), false)
    assert.deepEqual(names(), [])
  }
  await actOnChanges('Fetching', { kind: 'fetch' })
  assert.equal(getState().syncPlan, null)

  // a terminal opened while the remote answered is still the same workspace; another worktree is not
  started = async () => {
    setWorkspace(main('term_sync', 'term_new'))
    return { status: 'preview', plan }
  }
  await startSync()
  assert.deepEqual(getState().syncPlan, plan)
  started = async () => {
    setWorkspace(main('term_elsewhere'))
    return { status: 'preview', plan }
  }
  await startSync()
  assert.equal(getState().syncPlan, null)
  answer = offline
})

test('a commit or branch shows its lines only while its files are on screen', async () => {
  let files: () => Promise<unknown> = () => Promise.resolve({ files: [], truncated: false })
  const detail = { name: 'feat', commits: [], files: [], uncommitted: null }
  answer = (name) =>
    name === 'changes.commitFiles' ? files() : name === 'branches.detail' ? Promise.resolve(detail) : offline()
  setWorkspace(main('term_lines'))
  assert.equal(commitShowsFiles('c1'), false)
  const opening = toggleCommit('c1')
  // open, but its files are still on their way
  assert.equal(commitShowsFiles('c1'), false)
  await opening
  assert.equal(commitShowsFiles('c1'), true)
  await toggleCommit('c1')
  assert.equal(commitShowsFiles('c1'), false)
  files = offline
  await toggleCommit('c2')
  assert.equal(commitShowsFiles('c2'), false)

  toggleBranch('feat')
  assert.equal(branchShowsFiles('feat'), false)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(branchShowsFiles('feat'), true)
  toggleBranch('feat')
  assert.equal(branchShowsFiles('feat'), false)

  // the "Mostly" line opens a diff, and never closes the one its row opened
  const source = { kind: 'branch' as const, name: 'feat', path: 'package-lock.json' }
  showDiff(source)
  showDiff(source)
  assert.deepEqual(getState().openDiffs, [diffKey(source)])
  answer = offline
})

test('a stash is read once and asking to drop it never folds it; a failed read is tried again', async () => {
  const contents = { files: [], fileCount: 0 }
  let read: () => Promise<unknown> = offline
  answer = (name) => (name === 'changes.stashFiles' ? read() : offline())
  setWorkspace(main('term_stash'))
  sent.length = 0
  await openStash('s1')
  assert.deepEqual(getState().stashFiles.s1, { error: 'offline' })
  read = () => Promise.resolve(contents)
  await openStash('s1')
  assert.deepEqual([getState().stashFiles.s1, getState().openStashes], [contents, ['s1']])
  // opened again by the Drop button: still open, nothing read again
  await openStash('s1')
  assert.deepEqual([getState().openStashes, sent.length], [['s1'], 2])
  toggleStash('s1')
  assert.deepEqual(getState().openStashes, [])
  setWorkspace(main('term_other_stash'))
  assert.deepEqual(getState().stashFiles, {})
  answer = offline
})

test('the filter finds files by any part of their path, and what it hides is out of reach of Stage all', () => {
  const row = (path: string, area = 'unstaged', extra = {}) =>
    ({ area, path, from: null, status: 'M', ...extra }) as Parameters<typeof shownChanges>[0][number]
  const rows = [
    row('src/search/Tags.ts'),
    row('src/ui/list.ts'),
    row('docs/search.md', 'untracked'),
    row('src/new.ts', 'staged', { status: 'R', from: 'src/search/old.ts' }),
    row('search-wt/', 'untracked', { nested: { kind: 'worktree', files: 3 } })
  ]
  const paths = (filter: string) => shownChanges(rows, filter).map((each) => each.path)
  assert.equal(shownChanges(rows, '  '), rows)
  assert.deepEqual(paths('SEARCH/'), ['src/search/Tags.ts', 'src/new.ts'])
  assert.deepEqual(paths('tags src'), ['src/search/Tags.ts'])
  assert.deepEqual(paths('nothing'), [])
  assert.deepEqual(stagePlan(shownChanges(rows, 'search')).paths, ['src/search/Tags.ts', 'docs/search.md'])

  // offered past a length, and never gone while it is in use
  const long = Array.from({ length: FILTER_PAST + 1 }, (_, i) => row(`${i}.ts`))
  assert.deepEqual(
    [offersFilter(long, ''), offersFilter(long.slice(1), ''), offersFilter([], 'x')],
    [true, false, true]
  )
  // another worktree starts with every file shown
  setWorkspace(main('term_filter'))
  setChangeFilter('tags')
  assert.equal(isFiltering(), true)
  setWorkspace(main('term_filter_other'))
  assert.equal(getState().changeFilter, '')
})

test('newest first puts what has no age last, and holds still while the pointer is over the list', () => {
  const row = (path: string, writtenAt?: number) =>
    ({ area: 'unstaged', path, from: null, status: 'M', ...(writtenAt ? { writtenAt } : {}) }) as const
  const paths = (rows: readonly { path: string }[]) => rows.map((each) => each.path)
  const first = byAge([row('a', 10), row('gone'), row('b', 30), row('c', 20), row('gone too')])
  assert.deepEqual(paths(first), ['b', 'c', 'a', 'gone', 'gone too'])
  // an agent writes a and adds d while the pointer is over the rows
  const now = [row('a', 90), row('gone'), row('b', 30), row('c', 20), row('d', 99)]
  assert.deepEqual(paths(byAge(now, first.map(changeKey))), ['b', 'c', 'a', 'gone', 'd'])
  assert.deepEqual(paths(byAge(now)), ['d', 'a', 'b', 'c', 'gone'])
})

test('the order is remembered, and write times are asked for only while they show', async () => {
  let kept = true
  answer = (name) =>
    name === 'ui.newestFirst'
      ? Promise.resolve({ on: kept })
      : name === 'changes.get'
        ? Promise.resolve(tree(['a.ts']))
        : offline()
  const asked = () => sent.filter((each) => each.name === 'changes.get').map((each) => 'ages' in (each.input as object))
  setWorkspace(main('term_order'))
  sent.length = 0
  await loadChanges()
  assert.deepEqual([getState().newestFirst, asked()], [false, [false]])
  await restoreNewestFirst()
  await loadChanges()
  assert.equal(getState().newestFirst, true)
  assert.equal(asked().at(-1), true)
  setNewestFirst(false)
  assert.deepEqual(sent.filter((each) => each.name === 'ui.newestFirst').at(-1)!.input, { set: false })
  sent.length = 0
  await loadChanges()
  assert.deepEqual(asked(), [false])
  kept = false
  await restoreNewestFirst()
  assert.equal(getState().newestFirst, false)
  answer = offline
})

test('a question is drafted and sent only on Send; an agent whose state changed is shown again first', async () => {
  const agent = (terminalId: string, state: string) => ({ terminalId, label: terminalId, state })
  let agents = [agent('t1', 'done'), agent('t2', 'waiting')]
  let answered: unknown = { sent: true, state: 'done' }
  answer = (name) =>
    name === 'ask.recipients'
      ? Promise.resolve({ recipients: agents })
      : name === 'ask.send'
        ? Promise.resolve(answered)
        : name === 'changes.get'
          ? Promise.resolve(tree(['a.ts']))
          : offline()
  const asked = () => sent.filter((each) => each.name === 'ask.send').map((each) => each.input as { seen: string })
  setWorkspace(main('term_ask'))
  await loadChanges()
  sent.length = 0
  await openAsk('unstaged:a.ts', ['a.ts'])
  assert.match(getState().ask!.text, /why you changed "a\.ts"/)
  assert.equal(askedAgent()?.terminalId, 't1')
  assert.equal(asked().length, 0)

  // one that waits for an answer is never sent anything
  editAsk({ to: 't2' })
  assert.equal(needsAnswer(askedAgent()), true)
  assert.equal(await sendAsk(), false)
  assert.equal(asked().length, 0)

  // it went to work meanwhile: the draft stays, the new state shows, and only the next Send goes out
  editAsk({ to: 't1', text: 'why?' })
  answered = { sent: false, state: 'working' }
  agents = [agent('t1', 'working')]
  assert.equal(await sendAsk(), false)
  assert.deepEqual([getState().ask?.text, askedAgent()?.state, getState().busy], ['why?', 'working', null])
  assert.match(getState().ask?.error ?? '', /Nothing was sent/)
  answered = { sent: true, state: 'working' }
  assert.equal(await sendAsk(), true)
  assert.deepEqual(
    asked().map((each) => each.seen),
    ['done', 'working']
  )
  assert.equal(getState().ask, null)

  // the same button closes it, no agent is said so, and another worktree starts without a draft
  await openAsk('all', ['a.ts'])
  await openAsk('all', ['a.ts'])
  assert.equal(getState().ask, null)
  agents = []
  await openAsk('all', ['a.ts'])
  assert.deepEqual([getState().ask?.recipients, askedAgent(), await sendAsk()], [[], null, false])
  setWorkspace(main('term_ask_other'))
  assert.equal(getState().ask, null)
  answer = offline
})

test('an agent is found by its folder however the path is spelled, and only where Orca says so', () => {
  const ready = { ...tree([]), agents: [{ dir: 'C:\\work\\siren', state: 'working' }] } as unknown as Parameters<
    typeof agentAt
  >[1]
  assert.equal(agentAt('c:/work/siren/', ready), 'working')
  assert.equal(agentAt('C:/work/barb', ready), null)
  assert.equal(agentAt('C:/work/siren', tree([]) as unknown as Parameters<typeof agentAt>[1]), null)
  assert.equal(agentAt('C:/work/siren', null), null)
})

test('a pull request is offered where the branch is clean and pushed, and made only once confirmed', async () => {
  const plan = {
    targets: [{ repo: 'acme/app', kind: 'only', base: 'main', branches: ['main', 'dev'] }],
    target: 'acme/app',
    base: 'main',
    head: 'feat',
    headRepo: 'acme/app',
    headOid: 'abc',
    title: 'feat: tags',
    body: '- one',
    files: [],
    fileCount: 0,
    commits: 1,
    unpushed: 0,
    existing: null,
    blocked: null as string | null
  }
  const clean = { ...tree([]), upstream: 'origin/feat', branch: 'feat' }
  let shown: unknown = { ...tree(['a.ts']), upstream: 'origin/feat', branch: 'feat' }
  let planned: () => Promise<unknown> = () => Promise.resolve(plan)
  let made: () => Promise<unknown> = () => Promise.resolve({ status: 'created', repo: 'acme/app', number: 42 })
  answer = (name) =>
    name === 'changes.get'
      ? Promise.resolve(shown)
      : name === 'pull.offer'
        ? Promise.resolve({ offer: true })
        : name === 'pull.plan'
          ? planned()
          : name === 'pull.create'
            ? made()
            : offline()
  const asked = (name: string) => sent.filter((each) => each.name === name)
  setWorkspace(main('term_pull'))
  showChanges()
  sent.length = 0
  // uncommitted files, or no upstream: GitHub is not even asked
  await loadChanges()
  await loadPullOffer()
  shown = { ...clean, upstream: null }
  await loadChanges()
  await loadPullOffer()
  assert.equal(asked('pull.offer').length, 0)
  shown = clean
  await loadChanges()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(getState().pullOffer?.offer, true)
  // and once it answered, not again with every refresh
  await loadChanges()
  await loadPullOffer()
  assert.equal(asked('pull.offer').length, 1)

  await planPull()
  assert.deepEqual([getState().pullForm?.title, getState().pullForm?.draft], ['feat: tags', true])
  editPull({ title: 'My words' })
  // another target keeps what was written, and a failed read keeps the form
  planned = () => Promise.resolve({ ...plan, base: 'dev', title: 'other' })
  await planPull({ target: 'acme/app', base: 'dev' })
  assert.deepEqual([getState().pullForm?.title, getState().pullForm?.plan?.base], ['My words', 'dev'])
  planned = offline
  await planPull({ target: 'acme/app', base: 'main' })
  assert.deepEqual([getState().pullForm?.plan?.base, getState().pullForm?.error], ['dev', 'offline'])
  assert.equal(asked('pull.create').length, 0)

  // refused: the form stays with the reason
  made = () => Promise.reject(new Error('signed out'))
  assert.equal(await createPull(), false)
  assert.deepEqual(
    [getState().pullForm?.title, getState().pullForm?.error, getState().busy],
    ['My words', 'signed out', null]
  )
  made = () => Promise.resolve({ status: 'created', repo: 'acme/app', number: 42 })
  assert.equal(await createPull(), true)
  const { workspace: _workspace, dir: _dir, ...input } = asked('pull.create').at(-1)!.input as Record<string, unknown>
  assert.deepEqual(input, {
    target: 'acme/app',
    base: 'dev',
    headOid: 'abc',
    title: 'My words',
    body: '- one',
    draft: true
  })
  assert.deepEqual([getState().pullForm, getState().view], [null, { kind: 'pr', repo: 'acme/app', number: 42 }])
  assert.equal(getState().notice?.text, 'Created #42 in acme/app')

  // what is blocked is never sent
  planned = () => Promise.resolve({ ...plan, blocked: 'nothing to open' })
  await planPull()
  const before = asked('pull.create').length
  assert.equal(await createPull(), false)
  assert.equal(asked('pull.create').length, before)
  closePull()
  showChanges()
  answer = offline
})

test('coming to the pull requests asks whether one can be created, by the tab and by the way back, and again after one was', async () => {
  let offer = true
  answer = (name) =>
    name === 'changes.get'
      ? Promise.resolve({ ...tree(['a.ts']), upstream: 'origin/feat', branch: 'feat' })
      : name === 'pull.offer'
        ? Promise.resolve({ offer })
        : offline()
  const asked = () => sent.filter((each) => each.name === 'pull.offer').length
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
  setWorkspace(main('term_offer'))
  showChanges()
  await loadChanges()
  await settled()
  sent.length = 0
  // uncommitted files: nothing is offered in Changes, and it is on the list
  showList('issue')
  await settled()
  assert.equal(asked(), 0)
  setListKind('pr')
  await settled()
  assert.deepEqual([asked(), getState().pullOffer?.offer], [1, true])
  showChanges()
  offer = false
  showList('pr')
  await settled()
  assert.deepEqual([asked(), getState().pullOffer?.offer], [2, false])
  showChanges()
  answer = offline
})

test('a worktree is removed only after the question about that very one, and never past a reason against it', async () => {
  const siren = { branch: 'feat/a', dir: '/w/siren', name: 'siren' }
  const barb = { branch: 'feat/b', dir: '/w/barb', name: 'barb' }
  let check: unknown = { blockers: ['.env would be lost'], extras: [], main: 'main' }
  let removed: () => Promise<unknown> = () => Promise.resolve({ message: 'Removed' })
  answer = (name) =>
    name === 'worktree.check' ? Promise.resolve(check) : name === 'worktree.remove' ? removed() : offline()
  const asked = () =>
    sent.filter((each) => each.name === 'worktree.remove').map((each) => (each.input as { target: string }).target)
  setWorkspace(main('term_clean'))
  sent.length = 0
  assert.equal(await confirmRemoval(), false)
  await askRemoval(siren)
  assert.deepEqual(getState().removal?.check, check)
  assert.equal(await confirmRemoval(), false)
  // not while it is still being looked at
  check = { blockers: [], extras: ['node_modules'], main: 'main' }
  const looking = askRemoval(siren)
  assert.equal(await confirmRemoval(), false)
  await looking
  // asked about another one: the first question is gone
  await askRemoval(barb)
  assert.equal(getState().removal?.tree, barb)
  assert.deepEqual(asked(), [])
  // refused by the worker, which looked again: the reason stays, and only a new question can go on
  removed = () => Promise.reject(new Error('a file appeared'))
  assert.equal(await confirmRemoval(), false)
  assert.equal(getState().removal?.error, 'a file appeared')
  assert.equal(await confirmRemoval(), false)
  assert.deepEqual(asked(), ['/w/barb'])
  removed = () => Promise.resolve({ message: 'Removed' })
  await askRemoval(barb)
  assert.equal(await confirmRemoval(), true)
  assert.deepEqual([asked(), getState().removal, getState().notice?.text], [['/w/barb', '/w/barb'], null, 'Removed'])
  await askRemoval(siren)
  closeRemoval()
  assert.equal(await confirmRemoval(), false)
  assert.equal(asked().length, 2)
  answer = offline
})

test('a diff shown in place grows a page at a time', () => {
  const first = { patch: '@@ a\n+1', total: 4, offset: 0, next: 2 }
  const second = { patch: '+2\n+3', total: 4, offset: 2, next: null }
  assert.deepEqual(joinPages(first, second), { patch: '@@ a\n+1\n+2\n+3', total: 4, offset: 0, next: null })
  // a first page replaces what was there: a refresh starts over
  assert.deepEqual(joinPages(second, first), first)
  assert.deepEqual(joinPages('loading', second), second)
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

test("a bot's chat is a place of its own only when Orca names it; an older Orca adds nothing", () => {
  const context = { workspaceId: 'folder:bot', branch: '', displayName: 'CRM', terminals: [] }
  assert.deepEqual(focusedChatOf(context), {})
  assert.deepEqual(focusedChatOf({ ...context, activeAgent: undefined }), {})
  assert.deepEqual(focusedChatOf({ ...context, activeAgent: null }), { chat: null })
  const chat = { surface: 'chat', orcaSessionId: 'chat-1', providerSessionId: null, terminalId: null, agent: null }
  assert.deepEqual(focusedChatOf({ ...context, activeAgent: chat }), { chat: 'chat-1' })
  assert.deepEqual(focusedChatOf({ ...context, activeAgent: { ...chat, surface: 'terminal' } }), { chat: null })

  const home: WorkspaceRef = { id: 'folder:bot', branch: '', displayName: 'CRM', terminalIds: [] }
  assert.equal(sameWorkspace(home, { ...home }), true)
  assert.equal(sameWorkspace({ ...home, chat: 'chat-1' }, { ...home, chat: 'chat-2' }), false)
  assert.equal(sameWorkspace({ ...home, chat: null }, home), true)
  // another folder of the same name, neither with a terminal, is another place
  assert.equal(sameWorkspace({ ...home, id: 'folder-1' }, { ...home, id: 'folder-2' }), false)
})

test("Fix with agent lists the PR worktree's agents, then the focused workspace's, then the bot", () => {
  const term = (id: string) => ({
    kind: 'terminal' as const,
    key: `terminal:${id}`,
    terminalId: id,
    workspaceId: null,
    label: id,
    state: 'done' as const
  })
  const bot = { kind: 'bot' as const, key: 'bot:b1:home', botId: 'b1', chatId: null, label: 'CRM' }
  assert.deepEqual(
    mergeRecipients([bot, term('w1')], [term('f1'), term('w1')]).map((each) => each.key),
    ['terminal:w1', 'terminal:f1', 'bot:b1:home']
  )
})

test('a fix is not sent to an agent that waits, and a state that changed is shown before anything goes out', async () => {
  const agent = (id: string, state: 'done' | 'waiting') => ({
    kind: 'terminal' as const,
    key: `terminal:${id}`,
    terminalId: id,
    workspaceId: 'w',
    label: id,
    state
  })
  let answered: unknown
  answer = (name) => (name === 'agent.send' ? Promise.resolve(answered) : offline())
  const asked = () => sent.filter((each) => each.name === 'agent.send').map((each) => each.input)
  const now = () => {
    const to = fixRecipient()
    return to?.kind === 'terminal' ? to.state : null
  }
  sent.length = 0
  setState({
    busy: null,
    pr: { repo: 'acme/app', number: 1, headRefName: 'feat' } as PullRequest,
    fix: {
      key: 'checks',
      target: { kind: 'checks' },
      text: 'my words',
      loading: false,
      recipients: [agent('t1', 'done'), agent('t2', 'waiting')],
      to: 'terminal:t2',
      error: null
    }
  })
  await sendFix()
  assert.equal(asked().length, 0)
  // once it has its answer the same draft can go; another agent's news changes nothing here
  agentMoved('t9', 'done')
  assert.equal(now(), 'waiting')
  agentMoved('t2', 'working')
  assert.equal(now(), 'working')
  // going from work to done is left to Send, and beginning to wait is not
  agentMoved('t2', 'done')
  assert.equal(now(), 'working')
  agentMoved('t2', 'blocked')
  await sendFix()
  assert.deepEqual([now(), asked().length], ['blocked', 0])

  editFix({ to: 'terminal:t1' })
  answered = { sent: false, state: 'waiting' }
  await sendFix()
  assert.deepEqual([now(), getState().fix?.text, getState().busy], ['waiting', 'my words', null])
  assert.match(getState().fix?.error ?? '', /Nothing was sent/)
  await sendFix()
  assert.equal(asked().length, 1)
  agentMoved('t1', 'done')
  answered = { sent: true, state: 'done' }
  await sendFix()
  assert.equal(getState().fix, null)
  assert.deepEqual(asked().at(-1), { terminalId: 't1', workspaceId: 'w', text: 'my words', seen: 'done' })
  setState({ pr: null, notice: null })
  answer = offline
})

test("a bot's list can show its projects' repositories and those its pull requests are on, once each", () => {
  const pull = (repo: string) => ({
    kind: 'pr' as const,
    repo,
    number: 1,
    title: '',
    state: 'OPEN' as const,
    isDraft: false,
    stateReason: null,
    url: '',
    via: '',
    chat: null,
    thisChat: false,
    server: null
  })
  const context = {
    bot: { id: 'b1', name: 'CRM' },
    role: 'home' as const,
    chatFocus: false,
    chat: null,
    repos: ['acme/crm'],
    pulls: [pull('stablyai/orca'), pull('ACME/crm'), pull('stablyai/orca')],
    worker: null
  }
  assert.deepEqual(botRepos(context), ['acme/crm', 'stablyai/orca'])
  assert.deepEqual(botRepos(null), [])
})

test('another chat of the same bot keeps the bot drawn; another workspace clears it', () => {
  const home: WorkspaceRef = { id: 'folder:bot', branch: '', displayName: 'CRM', terminalIds: [], chat: 'chat-1' }
  const bot = {
    bot: { id: 'b1', name: 'CRM' },
    role: 'home' as const,
    chatFocus: true,
    chat: null,
    repos: [],
    pulls: [],
    worker: null
  }
  setWorkspace(home)
  setState({ bot })
  setWorkspace({ ...home, chat: 'chat-2' })
  assert.equal(getState().bot, bot)
  setWorkspace(main('term_z'))
  assert.equal(getState().bot, null)
})

test("a picker's search matches every word typed, in any of a row's texts, any case", () => {
  assert.equal(matchesQuery('', 'main'), true)
  assert.equal(matchesQuery('  ', 'main'), true)
  assert.equal(matchesQuery('FEAT', 'feat/login'), true)
  assert.equal(matchesQuery('login crm', 'feat/login', 'crm · focused'), true)
  assert.equal(matchesQuery('login api', 'feat/login', 'crm · focused'), false)
  assert.equal(matchesQuery('x', null, undefined), false)
})

test('the branch picker offers to create only a new name without spaces', () => {
  const branches = [{ name: 'main' }, { name: 'feat/a' }]
  assert.equal(newBranchName('', branches), null)
  assert.equal(newBranchName('main', branches), null)
  assert.equal(newBranchName(' feat/b ', branches), 'feat/b')
  assert.equal(newBranchName('two words', branches), null)
})

test("the arrow keys walk a picker's rows and wrap at both ends", () => {
  assert.equal(stepPick(-1, 3, 1), 0)
  assert.equal(stepPick(-1, 3, -1), 2)
  assert.equal(stepPick(2, 3, 1), 0)
  assert.equal(stepPick(0, 3, -1), 2)
  assert.equal(stepPick(1, 0, 1), -1)
})

test("the header's two pickers start closed, a bot's home included, and opening one closes the other", async () => {
  const target = (dir: string) => ({
    dir,
    project: 'crm',
    branch: dir,
    name: dir,
    changes: 0,
    changedAt: null,
    focused: false,
    main: false
  })
  answer = (name) =>
    name === 'changes.targets'
      ? Promise.resolve({ targets: [target('a'), target('b')], selected: 'a' })
      : name === 'changes.branches'
        ? Promise.resolve({ branches: [{ name: 'a', current: true, checkedOutAt: null }] })
        : offline()
  // a bot's home has no terminals: its worktrees used to open the list on their own
  setWorkspace({ id: 'folder:home', branch: '', displayName: 'CRM', terminalIds: [] })
  await loadTargets()
  assert.equal(getState().pickerOpen, false)
  togglePicker()
  assert.equal(getState().pickerOpen, true)
  await toggleBranchMenu()
  assert.deepEqual([getState().pickerOpen, getState().branchMenu !== null], [false, true])
  togglePicker()
  assert.deepEqual([getState().pickerOpen, getState().branchMenu], [true, null])
  closePickers()
  assert.deepEqual([getState().pickerOpen, getState().branchMenu], [false, null])
  answer = offline
})

test('a worktree Git names is found however its path is spelled, and named as the repository list names it', () => {
  assert.equal(sameDir('C:/Users/me/crm/', 'c:\\Users\\me\\crm'), true)
  assert.equal(sameDir('/work/crm', '/work/CRM'), false)
  assert.equal(sameDir('/work/crm/', '/work/crm'), true)
  const targets = [
    { dir: 'C:\\work\\crm', project: 'crm', name: 'crm' },
    { dir: 'C:\\work\\crm\\snakehead', project: 'crm', name: 'snakehead' }
  ] as unknown as Parameters<typeof worktreeLabel>[1]
  assert.equal(worktreeLabel('C:/work/crm/snakehead', targets), 'crm/snakehead')
  assert.equal(worktreeLabel('C:/work/crm', targets), 'crm')
  assert.equal(worktreeLabel('D:/elsewhere', targets), 'D:/elsewhere')
  assert.equal(fileList(['a', 'b']), 'a, b')
  assert.equal(fileList(['a', 'b', 'c', 'd', 'e']), 'a, b, c +2')
})

test('picking a branch switches, opens the worktree that has it, or asks before stashing; Git errors show', async () => {
  const target = (dir: string, name: string, branch: string) => ({
    dir,
    project: 'crm',
    branch,
    name,
    changes: 0,
    changedAt: null,
    focused: false,
    main: name === 'crm'
  })
  const branches = [
    { name: 'feat', current: true, checkedOutAt: 'C:/work/crm/snakehead' },
    { name: 'main', current: false, checkedOutAt: 'C:/work/crm' },
    { name: 'side', current: false, checkedOutAt: null }
  ]
  let outcome: () => Promise<unknown> = () => Promise.resolve({ status: 'switched', message: 'Switched to side' })
  answer = (name) =>
    name === 'changes.targets'
      ? Promise.resolve({
          targets: [target('C:\\work\\crm', 'crm', 'main'), target('C:\\work\\crm\\snakehead', 'snakehead', 'feat')],
          selected: 'C:\\work\\crm\\snakehead'
        })
      : name === 'changes.branches'
        ? Promise.resolve({ branches })
        : name === 'changes.switchBranch'
          ? outcome()
          : name === 'changes.get'
            ? Promise.resolve(tree([]))
            : offline()
  setWorkspace({ id: 'folder:crm-home', branch: '', displayName: 'CRM bot', terminalIds: [] })
  await loadTargets()
  assert.equal(getState().changeDir, 'C:\\work\\crm\\snakehead')

  // main is checked out in the project's own checkout: that worktree is shown, nothing is asked of Git
  await toggleBranchMenu()
  sent.length = 0
  await switchTo('main')
  assert.equal(getState().changeDir, 'C:\\work\\crm')
  assert.equal(getState().branchMenu, null)
  assert.equal(getState().switchNotice?.text, 'main is checked out in worktree crm, so that worktree is shown now.')
  assert.ok(!sent.some((each) => each.name === 'changes.switchBranch'))

  // a free branch is switched to, and what Git did shows on every tab
  await switchTo('side')
  assert.deepEqual(
    sent.filter((each) => each.name === 'changes.switchBranch').map((each) => each.input),
    [{ workspace: getState().workspace, dir: 'C:\\work\\crm', name: 'side', stash: false }]
  )
  assert.deepEqual(getState().switchNotice, { tone: 'success', text: 'Switched to side' })

  // changes in the way: the switch asks, and only the stash choice stashes
  outcome = () => Promise.resolve({ status: 'blocked', files: ['a.ts'] })
  await switchTo('side')
  assert.equal(getState().switchNotice?.stashFor, 'side')
  assert.equal(
    getState().switchNotice?.text,
    'Switching to side would overwrite uncommitted changes (a.ts). Nothing was changed. Stash them and switch, or cancel.'
  )
  outcome = () => Promise.resolve({ status: 'switched', message: 'stashed and switched' })
  sent.length = 0
  await switchTo('side', true)
  assert.equal((sent.find((each) => each.name === 'changes.switchBranch')?.input as { stash: boolean }).stash, true)

  // a Git error is shown, never swallowed, and the panel is free again
  outcome = () => Promise.reject(new Error('Could not switch to side: index.lock exists'))
  await switchTo('side')
  assert.deepEqual(getState().switchNotice, { tone: 'danger', text: 'Could not switch to side: index.lock exists' })
  assert.equal(getState().busy, null)
  dismissSwitchNotice()
  assert.equal(getState().switchNotice, null)

  // the focused worktree switched: Orca names the same workspace with its new branch, and the notice stays
  setWorkspace({ id: 'wt:snakehead', branch: 'feat', displayName: 'snakehead', terminalIds: ['term_s'] })
  setState({ switchNotice: { tone: 'success', text: 'Switched to side' } })
  setWorkspace({ id: 'wt:snakehead', branch: 'side', displayName: 'snakehead', terminalIds: ['term_s'] })
  assert.equal(getState().switchNotice?.text, 'Switched to side')
  setWorkspace({ id: 'wt:other', branch: 'main', displayName: 'other', terminalIds: ['term_o'] })
  assert.equal(getState().switchNotice, null)
  answer = offline
})
