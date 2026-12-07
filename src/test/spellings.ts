import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const swapped = (text: string) =>
  text.replace(/[a-z]/gi, (char) => (char === char.toLowerCase() ? char.toUpperCase() : char.toLowerCase()))

/** Whether names on this disk differ by more than their case, as seen at a folder that exists. */
export const foldsCase = (dir: string): boolean => existsSync(join(dirname(dir), swapped(basename(dir))))

/** Other ways to write the path of a folder that exists: the other slashes, and where the disk folds it the other case. */
export function spellings(dir: string): string[] {
  const slashes = process.platform === 'win32' ? [dir.replace(/\\/g, '/'), dir.replace(/\//g, '\\')] : [`${dir}/`]
  const cased = foldsCase(dir)
    ? slashes.map((each) => each.slice(0, -basename(dir).length - 1) + swapped(each.slice(-basename(dir).length - 1)))
    : []
  return [...slashes, ...cased]
}
