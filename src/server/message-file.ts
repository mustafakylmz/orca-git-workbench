// A message to an agent, kept in a file for it to read. Logs, comments and what a person wrote cannot be
// typed as they are: should the agent have left its terminal, a shell would run them line by line. So the
// text goes into a file only this user can read, outside every repository, and one fixed line is typed.
import { lstat, mkdtemp, readdir, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PREFIX = 'git-workbench-message-'
const NAME = 'message.md'
/** An agent may come to a message late; after a day it is not going to. */
const KEPT_MS = 24 * 3_600_000

/** Removes a message and its folder, and nothing else that may be in it. */
async function forget(dir: string): Promise<void> {
  await unlink(join(dir, NAME)).catch(() => undefined)
  await rmdir(dir).catch(() => undefined)
}

async function forgetOld(root: string, now: number): Promise<void> {
  for (const name of await readdir(root).catch(() => [])) {
    if (!name.startsWith(PREFIX)) continue
    const dir = join(root, name)
    const found = await lstat(dir).catch(() => null)
    // never through a link, which someone else could have put there
    if (found?.isDirectory() && now - found.mtimeMs > KEPT_MS) await forget(dir)
  }
}

/** Keeps the text in a file of its own. Its path has forward slashes, which every shell and agent reads. */
export async function keepMessage(
  text: string,
  root = tmpdir(),
  now = Date.now()
): Promise<{ file: string; forget: () => Promise<void> }> {
  await forgetOld(root, now)
  const dir = await mkdtemp(join(root, PREFIX))
  const file = join(dir, NAME)
  await writeFile(file, text, { mode: 0o600 })
  return { file: process.platform === 'win32' ? file.replace(/\\/g, '/') : file, forget: () => forget(dir) }
}
