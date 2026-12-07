import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { t } from '../i18n.ts'
import { isDefaultBranch, pullCreator, pushedHead } from './create-pull.ts'
import { run, type RunOptions } from './exec.ts'

/**
 * A repository on `feat/tags` as it looks after a push to a GitHub repository that does not exist: the
 * remote's address and its tracking refs are only written down, and nothing here uses the network.
 */
async function pushed(origin = 'https://github.com/acme/field-notes.git') {
  const dir = await mkdtemp(join(tmpdir(), 'orca-gw-pull-'))
  const git = (...args: string[]) => run('git', ['-C', dir, ...args]).then((out) => out.trim())
  const commit = async (subject: string, file = 'a.txt') => {
    await writeFile(join(dir, file), `${subject}\n`)
    await git('add', '.')
    await git('commit', '-q', '-m', subject)
    return git('rev-parse', 'HEAD')
  }
  await git('init', '-q', '-b', 'main')
  for (const [key, value] of [
    ['user.name', 'Test'],
    ['user.email', 'test@example.com'],
    ['core.autocrlf', 'false']
  ])
    await git('config', key!, value!)
  const base = await commit('first')
  await git('remote', 'add', 'origin', origin)
  await git('update-ref', 'refs/remotes/origin/main', base)
  await git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  await git('switch', '-q', '-c', 'feat/tags')
  await commit('feat: search notes by tag')
  const head = await commit('feat: show tags in the list')
  await git('update-ref', 'refs/remotes/origin/feat/tags', head)
  await git('config', 'branch.feat/tags.remote', 'origin')
  await git('config', 'branch.feat/tags.merge', 'refs/heads/feat/tags')
  return { dir, git, commit, head }
}

const repository = (nameWithOwner: string, pulls: { number: number; from: string }[] = []) => ({
  nameWithOwner,
  defaultBranchRef: { name: 'main' },
  refs: { nodes: ['develop', 'feat/tags', 'main', '--web'].map((name) => ({ name })) },
  pullRequests: {
    nodes: pulls.map(({ number, from }) => ({ number, headRepository: { nameWithOwner: from } }))
  }
})

/** gh, stood in for: it records what it is asked and never reaches GitHub. */
function standIn(oid: () => string) {
  const calls: { args: string[]; options?: RunOptions }[] = []
  const github = {
    own: repository('acme/field-notes'),
    parent: null as ReturnType<typeof repository> | null,
    gone: false,
    ahead: 2,
    create: (): string => 'https://github.com/acme/field-notes/pull/42\n'
  }
  const call = async (args: string[], options?: RunOptions) => {
    calls.push({ args, options })
    if (args[0] === 'api' && args[1] === 'graphql') {
      const ref = github.gone ? null : { target: { oid: oid() } }
      return JSON.stringify({ data: { repository: { ...github.own, ref, parent: github.parent } } })
    }
    if (args[0] === 'api')
      return JSON.stringify({
        ahead_by: github.ahead,
        files: [
          { filename: 'src/tags.ts', status: 'added', additions: 48, deletions: 0 },
          { filename: 'src/new.ts', previous_filename: 'src/old.ts', status: 'renamed', additions: 1, deletions: 1 }
        ],
        commits: [
          { commit: { message: 'feat: search notes by tag\n\nmore' } },
          { commit: { message: "Merge branch 'main'" } },
          { commit: { message: 'feat: show tags in the list' } }
        ]
      })
    if (args[0] === 'pr' && args[1] === 'create') return github.create()
    throw new Error(`unexpected gh ${args.join(' ')}`)
  }
  const created = () => calls.filter((each) => each.args[0] === 'pr')
  return { call, calls, github, created }
}

test('the form is filled from the branch as GitHub has it, with every file by name', async () => {
  const { dir, commit, head } = await pushed()
  const { call, calls, created } = standIn(() => head)
  const plan = await pullCreator(call).plan(dir)
  assert.deepEqual(
    [plan.target, plan.base, plan.head, plan.headOid, plan.title, plan.unpushed],
    ['acme/field-notes', 'main', 'feat/tags', head, 'feat: show tags in the list', 0]
  )
  assert.equal(plan.body, '- feat: search notes by tag\n- feat: show tags in the list')
  assert.deepEqual(
    plan.files.map((file) => [file.status, file.path, file.from, file.added, file.removed]),
    [
      ['A', 'src/tags.ts', null, 48, 0],
      ['R', 'src/new.ts', 'src/old.ts', 1, 1]
    ]
  )
  assert.deepEqual([plan.commits, plan.existing, plan.blocked], [2, null, null])
  assert.equal(calls[1]!.args[1], 'repos/acme/field-notes/compare/main...feat%2Ftags?per_page=100')
  // what is only on this computer is counted, and the title stays that of the last pushed commit
  await commit('wip, not pushed')
  const later = await pullCreator(call).plan(dir)
  assert.deepEqual([later.unpushed, later.title], [1, 'feat: show tags in the list'])
  // looking creates nothing
  assert.equal(created().length, 0)
})

test('confirming runs one gh pr create that cannot push, whose values are never flags or shell text', async () => {
  const { dir, git, commit, head } = await pushed()
  await commit('wip, not pushed')
  const { call, created } = standIn(() => head)
  const refs = await git('for-each-ref', 'refs/remotes')
  const body = '--web\n$(touch pwned) `touch pwned` "; rm -rf x\n'
  const made = await pullCreator(call).create(dir, {
    target: 'acme/field-notes',
    base: 'main',
    headOid: head,
    title: '--body=$(touch pwned)\n"; touch pwned',
    body,
    draft: true
  })
  assert.deepEqual(made, { status: 'created', repo: 'acme/field-notes', number: 42 })
  assert.equal(created().length, 1)
  const { args, options } = created()[0]!
  assert.deepEqual(args, [
    'pr',
    'create',
    '--repo=acme/field-notes',
    '--base=main',
    '--head=feat/tags',
    '--title=--body=$(touch pwned) "; touch pwned',
    '--body-file=-',
    '--draft'
  ])
  assert.equal(options?.input, body)
  assert.equal(options?.env?.GH_PROMPT_DISABLED, '1')
  assert.equal(await git('for-each-ref', 'refs/remotes'), refs)
  // not a draft only when the person unticked it
  const ready = { target: 'acme/field-notes', base: 'develop', headOid: head, title: 'x', body: '', draft: false }
  await pullCreator(call).create(dir, ready)
  assert.ok(!created()[1]!.args.includes('--draft') && created()[1]!.args.includes('--base=develop'))
  // a branch GitHub does have, named like a flag, is still only a value
  await pullCreator(call).create(dir, { ...ready, base: '--web' })
  assert.ok(created()[2]!.args.includes('--base=--web') && !created()[2]!.args.includes('--web'))
})

test("a fork's pull request goes to the fork until the original is picked", async () => {
  const { dir, head } = await pushed('git@github.com:deniz/field-notes.git')
  const { call, calls, github, created } = standIn(() => head)
  github.own = repository('deniz/field-notes')
  github.parent = repository('acme/field-notes')
  const pulls = pullCreator(call)
  const plan = await pulls.plan(dir)
  assert.equal(plan.target, 'deniz/field-notes')
  assert.deepEqual(
    plan.targets.map((each) => [each.repo, each.kind]),
    [
      ['deniz/field-notes', 'fork'],
      ['acme/field-notes', 'original']
    ]
  )
  const original = await pulls.plan(dir, { target: 'acme/field-notes' })
  assert.equal(original.target, 'acme/field-notes')
  assert.match(calls.at(-1)!.args[1]!, /^repos\/acme\/field-notes\/compare\/main\.\.\.deniz%3Afeat%2Ftags/)
  const wanted = { target: 'acme/field-notes', base: 'main', headOid: head, title: 'x', body: '', draft: true }
  await pulls.create(dir, wanted)
  assert.ok(created()[0]!.args.includes('--repo=acme/field-notes'))
  assert.ok(created()[0]!.args.includes('--head=deniz:feat/tags'))
  // any other repository or branch is refused before gh is asked to create anything
  await assert.rejects(pulls.create(dir, { ...wanted, target: 'evil/elsewhere' }), /cannot go to evil\/elsewhere/)
  await assert.rejects(pulls.create(dir, { ...wanted, base: 'nope' }), /no branch named nope/)
  assert.equal(created().length, 1)
})

test('one that exists is answered, not doubled; nothing to merge, a moved branch and a missing title are refused', async () => {
  const { dir, head } = await pushed()
  let now = head
  const { call, github, created } = standIn(() => now)
  const pulls = pullCreator(call)
  const wanted = { target: 'acme/field-notes', base: 'main', headOid: head, title: 'x', body: '', draft: true }

  github.own = repository('acme/field-notes', [
    { number: 7, from: 'someone/field-notes' },
    { number: 12, from: 'Acme/Field-Notes' }
  ])
  const plan = await pulls.plan(dir)
  assert.deepEqual([plan.existing, plan.blocked], [12, t('pull.exists', 12, 'acme/field-notes')])
  assert.deepEqual(await pulls.create(dir, wanted), { status: 'exists', repo: 'acme/field-notes', number: 12 })
  // another fork's branch of the same name is not this one's
  github.own = repository('acme/field-notes', [{ number: 7, from: 'someone/field-notes' }])
  assert.equal((await pulls.plan(dir)).existing, null)

  github.ahead = 0
  assert.equal((await pulls.plan(dir)).blocked, t('pull.noCommits', 'feat/tags', 'main'))
  await assert.rejects(pulls.create(dir, wanted), /nothing to open/)
  github.ahead = 2
  assert.equal((await pulls.plan(dir, { base: 'feat/tags' })).blocked, t('pull.sameBranch', 'feat/tags'))
  await assert.rejects(pulls.create(dir, { ...wanted, title: ' \n ' }), /title first/)
  now = 'f'.repeat(40)
  await assert.rejects(pulls.create(dir, wanted), /new commits on GitHub/)
  now = head
  github.gone = true
  await assert.rejects(pulls.plan(dir), /not on GitHub/)
  github.gone = false
  assert.equal(created().length, 0)

  // made by someone else between the last look and gh: gh names it
  github.create = () => {
    throw new Error('a pull request for branch "feat/tags" already exists:\nhttps://github.com/acme/field-notes/pull/9')
  }
  assert.deepEqual(await pulls.create(dir, wanted), { status: 'exists', repo: 'acme/field-notes', number: 9 })
  github.create = () => 'Done.'
  await assert.rejects(pulls.create(dir, wanted), /Check acme\/field-notes/)
})

test('gh signed out says how to sign in', async () => {
  const { dir } = await pushed()
  const signedOut = async () => {
    throw new Error(t('gh.signedOut'))
  }
  await assert.rejects(pullCreator(signedOut).plan(dir), /gh auth login/)
})

test('only a branch that is on GitHub, and is not its default one, can have a pull request', async () => {
  const { dir, git, head } = await pushed()
  const found = await pushedHead(dir)
  assert.deepEqual(found, { repo: 'acme/field-notes', branch: 'feat/tags', oid: head, local: 'feat/tags' })
  assert.equal(await isDefaultBranch(dir, found!), false)
  assert.equal(await isDefaultBranch(dir, { ...found!, branch: 'main' }), true)
  // pushed under another name: that is the one GitHub knows
  await git('update-ref', 'refs/remotes/origin/deniz/tags', head)
  await git('config', 'branch.feat/tags.merge', 'refs/heads/deniz/tags')
  assert.equal((await pushedHead(dir))?.branch, 'deniz/tags')
  // never pushed, elsewhere than GitHub, or no branch at all
  await git('switch', '-q', '-c', 'fresh', '--no-track')
  assert.equal(await pushedHead(dir), null)
  await git('switch', '-q', 'feat/tags')
  await git('remote', 'set-url', 'origin', 'https://gitlab.com/acme/field-notes.git')
  assert.equal(await pushedHead(dir), null)
  await git('switch', '-q', '--detach')
  assert.equal(await pushedHead(dir), null)
})
