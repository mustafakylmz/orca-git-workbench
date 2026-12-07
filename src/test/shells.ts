// The real shells of this machine, to see that what the panel types runs nothing should the agent be gone.
import { spawnSync } from 'node:child_process'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert } from 'orca/testing'

/** One-line text anyone can write (a file's name, a title, a branch), each trying to send, run, hide or steer. */
export const HOSTILE = [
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
  '\u009b201~\u0085touch pwned touch pwned',
  'invoice‮txt.exe',
  '!touch pwned',
  // PowerShell takes curly quotes for straight ones
  'a” (New-Item pwned) “.ts',
  'a„ (New-Item pwned) „.ts',
  'a’ (New-Item pwned) ‘.ts',
  'a‛; New-Item pwned; ‚.ts',
  // what Windows makes a quote or a backtick of for a program that does not read Unicode
  'aʺ & echo x> pwned & ̎.ts',
  'a＂ & echo x> pwned & ̀.ts'
]

/** Reads each entry of a JSON list as a line typed at the prompt; a pipe would not carry every character. */
const POWERSHELL = `
$lines = [IO.File]::ReadAllText($env:GW_TYPED, [Text.Encoding]::UTF8) | ConvertFrom-Json
foreach ($line in $lines) { try { Invoke-Expression $line *> $null } catch { } }`

const SHELLS =
  process.platform === 'win32' ? (['powershell', 'cmd', 'bash'] as const) : (['bash', 'sh', 'pwsh'] as const)

/** Types each text, with Enter after it, and then each of its lines by itself, in a folder of their own. */
async function madeBy(shell: (typeof SHELLS)[number], texts: string[]): Promise<string[]> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-gw-shell-'))
  const beside = await mkdtemp(join(tmpdir(), 'orca-gw-typed-'))
  try {
    const typed = [...new Set(texts.flatMap((text) => [text, ...text.split(/[\r\n]+/)]))].filter((each) => each.trim())
    if (shell === 'powershell' || shell === 'pwsh') {
      const file = join(beside, 'typed.json')
      await writeFile(file, JSON.stringify(typed))
      const env = { ...process.env, GW_TYPED: file }
      spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL], { cwd: dir, env, timeout: 120_000 })
    } else {
      // a shell each: an open quote in one must not hide the next
      const args = shell === 'cmd' ? ['/q'] : []
      for (const text of typed) spawnSync(shell, args, { cwd: dir, input: `${text}\n`, timeout: 30_000 })
    }
    return await readdir(dir)
  } finally {
    for (const each of [dir, beside]) await rm(each, { recursive: true, force: true, maxRetries: 5 })
  }
}

/** Whether a shell is here and runs: Windows has a `bash` that only says no Linux is installed. */
function runs(shell: (typeof SHELLS)[number]): boolean {
  if (shell === 'cmd' || shell === 'powershell') return true
  return spawnSync(shell, ['-c', 'echo it runs'], { encoding: 'utf8', timeout: 60_000 }).stdout?.trim() === 'it runs'
}

/** Fails when any of these texts makes a file in a shell; the shells are shown to run what is typed first. */
export async function runNothing(texts: string[]): Promise<void> {
  for (const shell of SHELLS.filter(runs)) {
    assert.deepEqual(await madeBy(shell, ['echo x > proof']), ['proof'], shell)
    assert.deepEqual(await madeBy(shell, texts), [], shell)
  }
}
