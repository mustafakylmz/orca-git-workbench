import { assert, test } from 'orca/testing'
import { t } from '../i18n.ts'
import { hasNoPull, lightFrom, PROBE_QUERY } from './probe.ts'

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
