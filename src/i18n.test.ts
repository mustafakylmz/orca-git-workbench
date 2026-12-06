import { assert, test } from 'orca/testing'
import { around, currentLang, langOf, MESSAGES, names, parts, setLang, t, timeOfDay, type Lang } from './i18n.ts'
import { ago, describeRow, freshness } from './ui/format.ts'
import { inboxItem } from './test/fixtures.ts'

type Entry = string | ((...args: unknown[]) => string)
const LANGS = Object.keys(MESSAGES) as Lang[]
const table = (lang: Lang) => MESSAGES[lang] as unknown as Record<string, Entry>
const en = table('en')

/** Arguments for the messages whose arguments are a closed set, with every value of that set. */
const CHOICES: Record<string, unknown[][]> = {
  'time.ago': ['year', 'month', 'week', 'day', 'hour', 'minute'].map((unit) => [7, unit]),
  'time.agoShort': ['year', 'month', 'week', 'day', 'hour', 'minute'].map((unit) => [7, unit]),
  'method.label': [['SQUASH'], ['MERGE'], ['REBASE']],
  'method.autoMergeOn': [['SQUASH'], ['MERGE'], ['REBASE']],
  'list.openOrClosed': [['pr'], ['issue']],
  'list.loadingKind': [['pr'], ['issue']],
  'list.empty': [
    ['open', 'pr'],
    ['open', 'issue'],
    ['closed', 'pr'],
    ['closed', 'issue']
  ],
  'list.stateCount': [
    ['open', 901, 'pr'],
    ['closed', 901, 'pr'],
    ['open', 901, 'issue'],
    ['closed', 901, 'issue']
  ],
  'store.agentState': [['working'], ['blocked'], ['waiting'], ['done']],
  'bot.state': [['working'], ['completed'], ['failed'], ['stopped'], ['queued'], ['blocked']],
  'commits.outgoingTitle': [['origin/main'], [null]]
}

test("Orca's UI languages are all here", () => {
  assert.deepEqual([...LANGS].sort(), ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'ru', 'tr', 'zh', 'zh-Hant'])
})

test('every language has every key, of the same kind and with the same arguments', () => {
  const keys = Object.keys(en).sort()
  for (const lang of LANGS) {
    const own = table(lang)
    assert.deepEqual(Object.keys(own).sort(), keys, lang)
    for (const key of keys) {
      const a = en[key]
      const b = own[key]
      assert.equal(typeof b, typeof a, `${lang} ${key}`)
      if (typeof a === 'function' && typeof b === 'function') assert.equal(b.length, a.length, `${lang} ${key}`)
      if (typeof a === 'string' && typeof b === 'string') {
        assert.ok(b.trim() !== '' || a.trim() === '', `${lang} ${key} is empty`)
        // a chip's place is marked in every language, or in none
        assert.equal(b.includes('{ref}'), a.includes('{ref}'), `${lang} ${key} {ref}`)
      }
    }
  }
})

test('every placeholder English shows, every language shows too', () => {
  for (const [key, a] of Object.entries(en)) {
    if (typeof a !== 'function' || CHOICES[key]) continue
    // numbers under 1,000 read the same in every locale, and also stand in for names and paths
    const probes = Array.from({ length: a.length }, (_, i) => 901 + i)
    const shown = probes.filter((probe) => a(...probes).includes(String(probe)))
    assert.equal(shown.length, probes.length, `en ${key} drops an argument`)
    for (const lang of LANGS) {
      const text = (table(lang)[key] as (...args: unknown[]) => string)(...probes)
      for (const probe of shown) assert.ok(text.includes(String(probe)), `${lang} ${key} drops argument ${probe}`)
      assert.ok(!/undefined|NaN|\[object/.test(text), `${lang} ${key}: ${text}`)
    }
  }
  for (const [key, samples] of Object.entries(CHOICES)) {
    for (const lang of LANGS) {
      for (const args of samples) {
        const text = (table(lang)[key] as (...args: unknown[]) => string)(...args)
        assert.ok(text.trim() !== '' && !/undefined|NaN/.test(text), `${lang} ${key}(${args.join(', ')}): ${text}`)
        for (const arg of args)
          if (typeof arg === 'number') assert.ok(text.includes(String(arg)), `${lang} ${key} drops ${arg}`)
      }
    }
  }
})

test("Orca's language tag picks the language Orca itself would", () => {
  const cases: [string | null | undefined, Lang][] = [
    ['tr', 'tr'],
    ['tr-TR', 'tr'],
    ['TR', 'tr'],
    ['tr_TR', 'tr'],
    ['de', 'de'],
    ['de-AT', 'de'],
    ['es-419', 'es'],
    ['fr-CA', 'fr'],
    ['ja-JP', 'ja'],
    ['ko', 'ko'],
    ['pt', 'pt'],
    ['pt-BR', 'pt'],
    ['pt-PT', 'pt'],
    ['ru-RU', 'ru'],
    ['zh', 'zh'],
    ['zh-CN', 'zh'],
    ['zh-SG', 'zh'],
    ['zh-Hans', 'zh'],
    ['zh-Hans-HK', 'zh'],
    ['zh-Hant', 'zh-Hant'],
    ['zh-TW', 'zh-Hant'],
    ['zh_HK', 'zh-Hant'],
    ['zh-MO', 'zh-Hant'],
    ['zh-Hant-CN', 'zh-Hant'],
    ['en', 'en'],
    ['en-US', 'en'],
    ['ar', 'en'],
    ['he-IL', 'en'],
    ['trk', 'en'],
    ['toString', 'en'],
    ['', 'en'],
    [undefined, 'en'],
    [null, 'en']
  ]
  for (const [tag, lang] of cases) assert.equal(langOf(tag), lang, String(tag))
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
    assert.equal(t('image.percent', 42), '%42')

    setLang('de-DE')
    assert.equal(t('git.staged', 1), '1 Datei vorgemerkt')
    assert.equal(t('git.staged', 1234), '1.234 Dateien vorgemerkt')
    assert.equal(ago('2026-11-02T09:00:00Z', now), 'vor 3 Stunden')
    assert.deepEqual(around('pr.conflictsWith'), ['Konflikte mit ', ''])

    setLang('ru')
    assert.equal(t('count.comments', 1), '1 комментарий')
    assert.equal(t('count.comments', 3), '3 комментария')
    assert.equal(t('count.comments', 5), '5 комментариев')
    assert.equal(t('count.comments', 21), '21 комментарий')

    setLang('fr-FR')
    assert.equal(t('count.comments', 0), '0 commentaire')
    assert.equal(t('count.comments', 2), '2 commentaires')
    assert.equal(t('changes.confirmDiscard', 'a.ts'), 'Abandonner vos modifications de a.ts ?')
    assert.equal(t('list.stateCount', 'closed', 4, 'issue'), '4 fermées')

    setLang('pt-BR')
    assert.equal(t('list.stateCount', 'open', 1, 'pr'), '1 aberto')
    assert.equal(t('list.stateCount', 'open', 2, 'issue'), '2 abertas')

    setLang('ja-JP')
    assert.equal(ago('2026-11-02T09:00:00Z', now), '3 時間前')
    assert.equal(describeRow(item, false, now), '#42、チェック失敗、作成者 octocat、3 時間前、コメント 2 件')
    assert.deepEqual(around('pr.conflictsWith'), ['', ' と競合'])
    assert.equal(names(['a', 'b', 'c']), 'a、b、c')

    setLang('zh-TW')
    assert.equal(currentLang(), 'zh-Hant')
    assert.equal(t('git.staged', 2), '已暫存 2 個檔案')
    assert.equal(parts(['#42', '已合併']), '#42，已合併')

    setLang('zh-CN')
    assert.equal(t('git.staged', 2), '已暂存 2 个文件')

    setLang('es-419')
    assert.equal(names(['ana', 'bea']), 'ana y bea')
    assert.equal(ago('2026-11-02T09:00:00Z', now), 'hace 3 horas')
  } finally {
    setLang('en')
  }
  assert.equal(t('git.staged', 1), 'Staged 1 file')
  assert.equal(t('git.staged', 1234), 'Staged 1,234 files')
  assert.deepEqual(around('pr.conflictsWith'), ['Conflicts with ', ''])
  assert.equal(ago('2026-11-02T09:00:00Z', now), '3 hours ago')
  assert.equal(names(['a', 'b', 'c']), 'a, b, and c')
  assert.match(timeOfDay(Date.parse('2026-11-02T14:05:00')), /^2:05\sPM$/)
  assert.equal(setLang('en-US'), false)
})

test('a key a language lacks falls back to English, and so does any language Orca does not ship', () => {
  const de = MESSAGES.de as unknown as Record<string, Entry>
  const saved = de['common.refresh']
  try {
    setLang('de')
    de['common.refresh'] = ''
    assert.equal(t('common.refresh'), 'Refresh')
    delete de['common.refresh']
    assert.equal(t('common.refresh'), 'Refresh')
    de['common.refresh'] = saved
    assert.equal(t('common.refresh'), 'Aktualisieren')
    setLang('ar-EG')
    assert.equal(currentLang(), 'en')
    assert.equal(t('common.refresh'), 'Refresh')
  } finally {
    de['common.refresh'] = saved
    setLang('en')
  }
})
