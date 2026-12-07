import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { t } from '../i18n.ts'
import { run } from './exec.ts'
import { hasNoPull, lightFrom, PROBE_QUERY, prober } from './probe.ts'

const state = {
  updatedAt: '2026-01-01T00:00:00Z',
  state: 'OPEN',
  isDraft: false,
  headRefOid: 'abc',
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  reviewDecision: null
}
const lastCommit = { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] }

test('a header page and the light probe fingerprint an unchanged PR the same way', () => {
  // the header's `commits` only counts them: the rollup lives under its `lastCommit` alias
  const header = lightFrom({ ...state, commits: { totalCount: 2 }, lastCommit })
  const probe = lightFrom({ ...state, commits: lastCommit })
  assert.equal(header.rollup, 'SUCCESS')
  assert.equal(header.fingerprint, probe.fingerprint)
})

test('the probe reads the rollup in the shape the header does', () => {
  // without `contexts`, GitHub can answer SUCCESS for a commit the header calls FAILURE
  assert.match(PROBE_QUERY, /statusCheckRollup \{ state contexts\(/)
})

test('a pull request is offered only where GitHub said there is none, or an old one lacks the newest commits', () => {
  const none = (reason: string, absent?: true) => ({
    located: { repo: null, reason, branch: 'feat', ...(absent ? { absent } : {}) },
    light: null,
    pushedOid: 'new'
  })
  const found = (fields: object) => ({
    located: { repo: 'acme/app', number: 1 },
    light: lightFrom({ ...state, commits: lastCommit, ...fields }),
    pushedOid: 'new'
  })
  assert.equal(hasNoPull(none('No pull request for this branch.', true)), true)
  // no answer is no "none": offline, rate limited, not a repository
  assert.equal(hasNoPull(none('could not connect')), false)
  // signed out, trying to create one says what to set up
  assert.equal(hasNoPull(none(t('gh.signedOut'))), true)
  assert.equal(hasNoPull(found({ headRefOid: 'new' })), false)
  assert.equal(hasNoPull(found({ headRefOid: 'old' })), false)
  assert.equal(hasNoPull(found({ state: 'MERGED', headRefOid: 'new' })), false)
  assert.equal(hasNoPull(found({ state: 'MERGED', headRefOid: 'old' })), true)
  assert.equal(hasNoPull(found({ state: 'CLOSED', headRefOid: 'old' })), true)
})

test('once a pull request was opened it is known at once, and no other is offered for that branch', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-gw-probe-'))
  const git = (...args: string[]) => run('git', ['-C', dir, ...args])
  await git('init', '-q', '-b', 'feat')
  await git('-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '-q', '--allow-empty', '-m', 'first')
  const asked: string[] = []
  const light = lightFrom({ ...state, commits: lastCommit })
  const probe = prober(async (repo, number) => {
    asked.push(`${repo}#${number}`)
    return light
  })
  await probe.opened(dir, 'acme/app', 42)
  assert.equal(await probe.lacksPull(dir), false)
  const found = await probe.workspace(dir, false)
  assert.deepEqual([found.status, found.status === 'found' && found.number], ['found', 42])
  assert.deepEqual(await probe.known(dir), { repo: 'acme/app', number: 42 })
  // its state was read once, and the branch was never looked up
  assert.deepEqual(asked, ['acme/app#42'])

  // a state that could not be read is asked for again, and still nothing is offered
  let fail = true
  const later = prober(async () => {
    if (fail) throw new Error('offline')
    return light
  })
  await later.opened(dir, 'acme/app', 42)
  fail = false
  assert.equal(await later.lacksPull(dir), false)
  assert.equal((await later.workspace(dir, false)).status, 'found')
})
