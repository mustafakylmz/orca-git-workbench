import { spawnSync } from 'node:child_process'
import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { type Lang, MESSAGES, setLang } from '../i18n'
import { ASKED_FILES, nameForAgent, questionAbout } from './agent-text'

/** Names a file can have on some disk, each trying to send, run, hide or steer. */
const HOSTILE = [
  '$(touch pwned).ts',
  '`touch pwned`.ts',
  'a"; touch pwned; echo ".ts',
  "a'; touch pwned; echo '.ts",
  'a && touch pwned',
  'a | touch pwned',
  'a\ntouch pwned\n',
  'a\r\ntouch pwned\r\n',
  'a > pwned',
  '%COMSPEC% & echo x> pwned',
  '$([IO.File]::WriteAllText("pwned","x"))',
  '\u001b[201~\rtouch pwned\r',
  '\u009b201~\u0085touch pwned\u2028touch pwned',
  'invoice\u202etxt.exe',
  '!touch pwned'
]

test('a name is plain words: what could end a line, steer a terminal or mean something to a shell is spelled out', () => {
  assert.equal(nameForAgent('src/app/(shop)/[slug]/page ğü 日本.tsx'), '"src/app/(shop)/[slug]/page ğü 日本.tsx"')
  assert.equal(nameForAgent('a$(x).ts'), '"a[U+0024](x).ts"')
  assert.equal(nameForAgent('a\nb\u001b\u202e'), '"a[U+000A]b[U+001B][U+202E]"')
  for (const name of HOSTILE) {
    const inner = nameForAgent(name).slice(1, -1)
    assert.ok(!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}"'`$\\;&|<>!%^*?]/u.test(inner), inner)
  }
  assert.ok(nameForAgent('x'.repeat(5_000)).length < 400)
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

test('typed into a shell the agent left behind, the question runs nothing', async () => {
  const shells: [string, string[]][] =
    process.platform === 'win32'
      ? [
          ['powershell', ['-NoProfile', '-NonInteractive', '-Command', '-']],
          ['cmd', ['/q']],
          ['bash', []]
        ]
      : [['sh', []]]
  for (const [shell, args] of shells) {
    const dir = await mkdtemp(join(tmpdir(), 'orca-gw-shell-'))
    // the shell works: what is typed to it does run
    const typed = (input: string) => spawnSync(shell, args, { cwd: dir, input, timeout: 30_000 })
    if (typed('echo x > proof\n').error) continue
    assert.deepEqual(await readdir(dir), ['proof'], shell)
    for (const name of HOSTILE) typed(`${questionAbout([name])}\n`)
    typed(`${questionAbout(HOSTILE)}\n`)
    assert.deepEqual(await readdir(dir), ['proof'], shell)
  }
})
