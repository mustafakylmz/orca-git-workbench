import { assert, test } from 'orca/testing'
import { around, currentLang, langOf, MESSAGES, setLang, t } from './i18n.ts'
import { ago, describeRow, freshness } from './ui/format.ts'
import { inboxItem } from './test/fixtures.ts'

test('every key exists in English and Turkish, with the same arguments', () => {
  const en = Object.keys(MESSAGES.en).sort()
  const tr = Object.keys(MESSAGES.tr).sort()
  assert.deepEqual(tr, en)
  for (const key of en) {
    const a = MESSAGES.en[key as keyof typeof MESSAGES.en] as unknown
    const b = MESSAGES.tr[key as keyof typeof MESSAGES.tr] as unknown
    assert.equal(typeof b, typeof a, key)
    if (typeof a === 'function' && typeof b === 'function') assert.equal(b.length, a.length, key)
    if (typeof a === 'string') {
      assert.ok(a.trim() !== '' && (b as string).trim() !== '', key)
      // a chip's place is marked in both languages, or in neither
      assert.equal((b as string).includes('{ref}'), a.includes('{ref}'), key)
    }
  }
})

test("Orca's language tag picks Turkish for tr in any form, English otherwise", () => {
  for (const tag of ['tr', 'tr-TR', 'TR', 'tr_TR']) assert.equal(langOf(tag), 'tr', tag)
  for (const tag of ['en', 'en-US', 'de', 'trk', '', undefined, null]) assert.equal(langOf(tag), 'en', String(tag))
})

test('messages, times and rows follow the language', () => {
  const now = Date.parse('2026-11-02T12:00:00Z')
  try {
    assert.equal(setLang('tr-TR'), true)
    assert.equal(currentLang(), 'tr')
    assert.equal(t('git.staged', 2), "2 dosya stage'e alındı")
    assert.equal(ago('2026-11-02T09:00:00Z', now), '3 saat önce')
    assert.equal(freshness(now - 42_000, now), '42 sn önce')
    assert.equal(freshness(now - 1_000, now), 'az önce')
    const item = inboxItem({ updatedAt: '2026-11-02T09:00:00Z', comments: 2 })
    assert.equal(describeRow(item, false, now), "#42, check'ler başarısız, açan octocat, 3 saat önce, 2 yorum")
    assert.deepEqual(around('pr.conflictsWith'), ['', ' ile çakışıyor'])
    assert.equal(t('method.label', 'SQUASH'), 'Squash ile merge et')
    assert.equal(t('store.agentState', 'working'), 'çalışıyor')
  } finally {
    setLang('en')
  }
  assert.equal(t('git.staged', 1), 'Staged 1 file')
  assert.deepEqual(around('pr.conflictsWith'), ['Conflicts with ', ''])
  assert.equal(ago('2026-11-02T09:00:00Z', now), '3 hours ago')
  assert.equal(setLang('en-US'), false)
})
