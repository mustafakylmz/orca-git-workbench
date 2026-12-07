import { assert, test } from 'orca/testing'
import { type Lang, MESSAGES, setLang } from '../i18n'
import { HOSTILE, runNothing } from '../test/shells'
import { ASKED_FILES, nameForAgent, pointerTo, questionAbout } from './agent-text'

test('a name is plain words: what could end a line, steer a terminal or mean something to a shell is spelled out', () => {
  assert.equal(nameForAgent('src/app/(shop)/[slug]/page ğü 日本.tsx'), '"src/app/(shop)/[slug]/page ğü 日本.tsx"')
  assert.equal(nameForAgent('a$(x).ts'), '"a[U+0024](x).ts"')
  assert.equal(nameForAgent('a\nb\u001b\u202e'), '"a[U+000A]b[U+001B][U+202E]"')
  for (const name of HOSTILE) {
    const inner = nameForAgent(name).slice(1, -1)
    assert.ok(!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Pi}\p{Pf}\u201a\u201e\uff02"'`$\\;&|<>!%^*?]/u.test(inner), inner)
  }
  assert.ok(nameForAgent('x'.repeat(5_000)).length < 400)
  // an accent in two characters, as macOS writes it, is the letter
  assert.equal(nameForAgent('cafe\u0301.ts'), '"caf\u00e9.ts"')
})

test('the question is one line in every language, names each file once and says how many more there are', () => {
  const many = Array.from({ length: ASKED_FILES + 7 }, (_, i) => `src/f${i}.ts`)
  try {
    for (const lang of Object.keys(MESSAGES) as Lang[]) {
      setLang(lang)
      for (const paths of [['a.ts'], ['a.ts', 'b.ts', 'a.ts'], many, HOSTILE]) {
        const text = questionAbout(paths)
        assert.ok(!/[\n\r\u2028\u2029]/.test(text), lang)
        // outside the names, too, there is nothing a shell would act on
        assert.ok(!/[`$\\;&|<>!%^*?']/.test(text), `${lang}: ${text}`)
        assert.equal((text.match(/"/g) ?? []).length % 2, 0)
      }
      assert.equal((questionAbout(['a.ts', 'b.ts', 'a.ts']).match(/"a\.ts"/g) ?? []).length, 1)
      assert.ok(questionAbout(many).includes('7') && !questionAbout(many).includes(`f${ASKED_FILES}.ts`))
    }
  } finally {
    setLang('en')
  }
  assert.equal(
    questionAbout(['src/a.ts']),
    'Explain in plain words why you changed "src/a.ts" and whether that change is needed. If you did not change it, say so. Do not change any files.'
  )
})

test('typed into a shell the agent left behind, a question in any language and where a message is run nothing', async () => {
  const typed = [pointerTo('C:/Users/a b/Temp/git-workbench-message-x/message.md')]
  try {
    for (const lang of Object.keys(MESSAGES) as Lang[]) {
      setLang(lang)
      typed.push(questionAbout(HOSTILE))
      // French puts a curly apostrophe, a quote to PowerShell, before the name
      if (lang === 'en' || lang === 'fr') typed.push(...HOSTILE.map((name) => questionAbout([name])))
    }
  } finally {
    setLang('en')
  }
  await runNothing(typed)
})
