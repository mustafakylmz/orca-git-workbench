import { t } from '../i18n.ts'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'

const WINDOWS = process.platform === 'win32'

/**
 * Orca's own CLI ships beside the app. On Windows `orca` alone also names Orca.exe, the app this
 * worker runs in, whose folder is on the worker's PATH, so the CLI's folder comes first.
 */
const ORCA_BIN = join(dirname(process.execPath), process.platform === 'darwin' ? '../Resources/bin' : 'resources/bin')

/** A GUI app does not inherit the login shell's PATH, so Homebrew and the Orca CLI are added. */
const EXTRA_PATH = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/Applications/Orca.app/Contents/Resources/bin',
  join(process.env.HOME ?? '', '.local/bin'),
  // Claude Code's own installer puts it here on Windows, where HOME is usually unset
  ...(process.env.USERPROFILE ? [join(process.env.USERPROFILE, '.local', 'bin')] : [])
]

const PATH = [ORCA_BIN, ...(process.env.PATH ?? '').split(delimiter), ...EXTRA_PATH].filter(Boolean).join(delimiter)

/** Windows finds a command by its extension; a batch file would need a shell, which `execFile` does not start. */
const EXTENSIONS = WINDOWS
  ? (process.env.PATHEXT ?? '.COM;.EXE').split(';').filter((ext) => /^\.(com|exe)$/i.test(ext))
  : ['']

/**
 * Orca runs this worker with ELECTRON_RUN_AS_NODE, which would make an Electron app it starts run
 * as plain Node. Windows names variables in any case, so PATH replaces `Path` instead of joining it.
 */
const ENV = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(path|electron_run_as_node)$/i.test(name))),
  // nobody can answer a terminal prompt from a worker: a push that needs credentials fails instead of hanging
  GIT_TERMINAL_PROMPT: '0'
}

const samePath = (a: string, b: string) =>
  WINDOWS ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b)

/** The first `command` on `dirs`, never the app running this worker. */
export function findCommand(
  command: string,
  dirs: string[],
  extensions = EXTENSIONS,
  self = process.execPath
): string | null {
  for (const dir of dirs) {
    for (const extension of extensions) {
      const candidate = join(dir, command + extension)
      if (existsSync(candidate) && !samePath(candidate, self)) return candidate
    }
  }
  return null
}

const resolved = new Map<string, string>()

function which(command: string): string {
  const cached = resolved.get(command)
  if (cached) return cached
  const path = findCommand(command, PATH.split(delimiter)) ?? command
  resolved.set(command, path)
  return path
}

/** The line of stderr that says why. A crashed Node script prints where it threw before the error itself. */
export function stderrReason(stderr: string): string | null {
  const lines = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const first = lines[0] ?? null
  if (!first || !/^node:\S+:\d+$/.test(first)) return first
  return lines.find((line) => /^\w*Error\b/.test(line)) ?? first
}

export class CommandError extends Error {
  constructor(
    message: string,
    readonly missing = false
  ) {
    super(message)
  }
}

/**
 * Why Git refused: its `fatal:` or `error:` line, or the rejected ref of a push, rather than the
 * `To <remote>` line or progress a push prints first.
 */
export function gitReason(stderr: string): string | null {
  const reason = rawGitReason(stderr)
  const plain = explainGit(stderr)
  return plain && reason ? `${plain} (${reason})` : (plain ?? reason)
}

/** Git's common refusals said in plain words, with what to do next; null when Git's own words must do. */
export function explainGit(stderr: string): string | null {
  if (/\(fetch first\)|\(non-fast-forward\)|tip of your current branch is behind/.test(stderr))
    return t('git.explainBehind')
  if (/Not possible to fast-forward|Diverging branches can't be fast-forwarded|have diverged/.test(stderr))
    return t('git.explainDiverged')
  if (/index\.lock'?: File exists|Unable to create '[^']*index\.lock'/.test(stderr)) return t('git.explainLocked')
  if (/would be overwritten by (merge|checkout|switch)|untracked working tree files would be/.test(stderr))
    return t('git.explainLocalChanges')
  if (/Please tell me who you are|empty ident name|unable to auto-detect email address/.test(stderr))
    return t('git.explainIdentity')
  if (
    /Authentication failed|could not read Username|could not read Password|Permission denied \(publickey|terminal prompts disabled|Repository not found/.test(
      stderr
    )
  )
    return t('git.explainAuth')
  if (
    /Could not resolve host|Failed to connect to|Connection timed out|Could not read from remote repository/.test(
      stderr
    )
  )
    return t('git.explainOffline')
  return null
}

function rawGitReason(stderr: string): string | null {
  const lines = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const rejected = lines.find((line) => /^! \[(rejected|remote rejected)\]/.test(line))
  if (rejected) return t('git.pushRejected') + rejected.replace(/^! /, '')
  const said = lines.find((line) => /^(fatal|error):/.test(line))
  return said ? said.replace(/^(fatal|error):\s*/, '') : stderrReason(stderr)
}

export type RunOptions = {
  cwd?: string
  input?: string
  timeoutMs?: number
  /** Exit codes that still mean success, as 1 does for `git diff --no-index` when the files differ. */
  okExitCodes?: number[]
  /** Picks the line of stderr that says why; `stderrReason` by default. */
  reason?: (stderr: string) => string | null
  /** Variables added to the command's environment. */
  env?: Record<string, string>
  /** Bytes of output kept at most; 32 MiB unless a large diff needs more. */
  maxBuffer?: number
}

/** Runs a CLI and rejects with the stderr line that says why, so the panel can show it. */
export function run(command: string, args: string[], options: RunOptions = {}): Promise<string> {
  const timeout = options.timeoutMs ?? 30_000
  return new Promise((resolve, reject) => {
    const child = execFile(
      which(command),
      args,
      {
        cwd: options.cwd,
        timeout,
        maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024,
        env: { ...ENV, ...options.env, PATH }
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        const code = (error as NodeJS.ErrnoException).code
        if (typeof code === 'number' && options.okExitCodes?.includes(code)) return resolve(stdout)
        const cause =
          code === 'ENOENT'
            ? t('exec.missing', command)
            : error.killed
              ? t('exec.timeout', command, timeout)
              : ((options.reason ?? stderrReason)(stderr) ?? error.message)
        reject(new CommandError(cause, code === 'ENOENT'))
      }
    )
    if (options.input !== undefined) child.stdin?.end(options.input)
  })
}

export function git(dir: string, ...args: string[]): Promise<string | null> {
  return run('git', ['-C', dir, ...args], { timeoutMs: 5_000 }).then(
    (out) => out.trim(),
    () => null
  )
}
