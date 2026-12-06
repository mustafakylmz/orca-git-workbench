import { assert, test } from 'orca/testing'
import { setLang } from '../i18n'
import { inboxItem } from '../test/fixtures'
import { ago, agoShort, describeRow, freshness, MANY_LINES, mostlyOne, rowTone } from './format'

const now = Date.parse('2026-11-02T12:00:00Z')

test('a list row leads with what needs action', () => {
  const item = inboxItem({ updatedAt: '2026-11-02T09:00:00Z', comments: 2 })
  assert.equal(describeRow(item, true, now), 'app#42, checks failing, by octocat, 3 hours ago, 2 comments')
  assert.equal(describeRow(item, false, now), '#42, checks failing, by octocat, 3 hours ago, 2 comments')
  assert.equal(rowTone(item), 'danger')
  assert.equal(rowTone(inboxItem({ state: 'MERGED' })), 'done')
})

test('times read like GitHub', () => {
  assert.equal(ago('2026-11-02T11:59:30Z', now), 'just now')
  assert.equal(ago('2026-10-26T12:00:00Z', now), '1 week ago')
})

test('a row tells an age in little room, in each language its own way', () => {
  const at = (minutes: number) => now - minutes * 60_000
  assert.deepEqual(
    [0, 2, 61, 60 * 50].map((minutes) => agoShort(at(minutes), now)),
    ['just now', '2 min ago', '1 hr ago', '2 days ago']
  )
  // a clock set back must not show a time to come
  assert.equal(agoShort(now + 60_000, now), 'just now')
  try {
    setLang('tr')
    assert.equal(agoShort(at(2), now), '2 dk önce')
  } finally {
    setLang('en')
  }
})

test('freshness counts seconds within the minute, then falls back to ago', () => {
  const now = 1_000_000_000
  assert.equal(freshness(now - 2_000, now), 'just now')
  assert.equal(freshness(now - 42_000, now), '42s ago')
  assert.equal(freshness(now - 120_000, now), '2 minutes ago')
})

test('a large list names the one file that makes most of it', () => {
  const file = (path: string, added: number | null, removed: number | null = 0) => ({ path, added, removed })
  const lock = file('package-lock.json', 4_400, 100)
  assert.equal(mostlyOne([file('a.ts', 30), lock, file('logo.png', null, null)]), lock)
  // removed lines count as much as added ones
  const gone = file('old.ts', 0, 600)
  assert.equal(mostlyOne([file('a.ts', 10), gone]), gone)
  // more than half, of more than MANY_LINES: neither exactly
  assert.equal(mostlyOne([file('a.ts', 400), file('b.ts', 400)]), null)
  assert.equal(mostlyOne([file('a.ts', MANY_LINES - 1), file('b.ts', 1)]), null)
  assert.equal(mostlyOne([file('a.ts', MANY_LINES), file('b.ts', 1)])?.path, 'a.ts')
  // a single file's own row says it already
  assert.equal(mostlyOne([lock]), null)
  assert.equal(mostlyOne([{ added: undefined }, {}]), null)
})
