// Added and removed line counts, as `git diff --numstat` gives them, and diffs read a page at a time
// so a large file never overflows the panel's message limit.
import { open, stat } from 'node:fs/promises'
import type { DiffPage, LineCounts } from '../protocol.ts'

/** Lines a diff page carries at most: the panel draws every one. */
export const PAGE_LINES = 1_500
/** Characters a page carries at most, far below the 1 MiB a panel message may hold. */
export const PAGE_CHARS = 300_000

/** Reads `--numstat -z`: `a<TAB>d<TAB>path`, or for a rename `a<TAB>d<TAB>` then the old and new path; `-` counts mean binary. */
export function parseNumstat(out: string): Map<string, LineCounts> {
  const counts = new Map<string, LineCounts>()
  const fields = out.split('\0')
  for (let i = 0; i < fields.length; i++) {
    const record = fields[i]!.replace(/^\r?\n/, '')
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(record)
    if (!match) continue
    let path = match[3]!
    // a rename's paths follow in the next two fields: the new one names the row
    if (path === '') {
      i += 2
      path = fields[i] ?? ''
    }
    if (!path) continue
    const binary = match[1] === '-' || match[2] === '-'
    const known = counts.get(path)
    const added = binary ? null : Number(match[1])
    const removed = binary ? null : Number(match[2])
    counts.set(
      path,
      known ? { added: sum(known.added, added), removed: sum(known.removed, removed) } : { added, removed }
    )
  }
  return counts
}

const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b)

/** What rows add up to; binary files count as nothing. */
export function totalOf(rows: readonly Partial<LineCounts>[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const row of rows) {
    added += row.added ?? 0
    removed += row.removed ?? 0
  }
  return { added, removed }
}

/** Files larger than this are not counted: reading them would cost more than the count is worth. */
const COUNTED_BYTES = 64 * 1024 * 1024
/** Git calls a file binary when its first 8000 bytes hold a NUL. */
const SNIFFED_BYTES = 8_000
const CHUNK = 1024 * 1024

/**
 * An untracked file's lines, all of them added, read a chunk at a time. A binary file counts as
 * null, as numstat's `-`; a missing or very large one has no count at all.
 */
export async function countLines(file: string): Promise<Partial<LineCounts>> {
  try {
    const info = await stat(file)
    if (!info.isFile() || info.size > COUNTED_BYTES) return {}
    if (info.size === 0) return { added: 0, removed: 0 }
    const handle = await open(file, 'r')
    try {
      const buffer = Buffer.alloc(Math.min(CHUNK, info.size))
      let lines = 0
      let last = 10
      for (let at = 0; at < info.size;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, at)
        if (bytesRead === 0) break
        const chunk = buffer.subarray(0, bytesRead)
        if (at === 0 && chunk.subarray(0, SNIFFED_BYTES).includes(0)) return { added: null, removed: null }
        for (let i = chunk.indexOf(10); i >= 0; i = chunk.indexOf(10, i + 1)) lines++
        last = chunk[bytesRead - 1]!
        at += bytesRead
      }
      // a last line without a newline still counts
      return { added: last === 10 ? lines : lines + 1, removed: 0 }
    } finally {
      await handle.close()
    }
  } catch {
    return {}
  }
}

/** The hunks of a diff, without the `diff --git` and `index` lines above the first one; null for a binary file. */
export function hunkLines(out: string): string[] | null {
  const lines = out.replace(/\r?\n$/, '').split(/\r?\n/)
  const first = lines.findIndex((line) => line.startsWith('@@'))
  if (first < 0) return lines.some((line) => /^Binary files /.test(line)) ? null : []
  return lines.slice(first)
}

/**
 * One page of a diff from line `offset`: at most PAGE_LINES lines and PAGE_CHARS characters, cut at
 * a line. `next` is where the following page starts, null on the last one.
 */
export function pageOf(out: string, offset = 0, maxLines = PAGE_LINES, maxChars = PAGE_CHARS): DiffPage {
  const lines = hunkLines(out)
  if (lines === null) return { patch: null, total: 0, offset: 0, next: null }
  const start = Math.max(0, Math.min(Math.floor(offset) || 0, lines.length))
  let end = start
  let chars = 0
  while (end < lines.length && end - start < maxLines) {
    // a single line longer than a page is cut rather than sent whole
    const line = lines[end]!
    if (end > start && chars + line.length + 1 > maxChars) break
    chars += Math.min(line.length, maxChars) + 1
    end++
  }
  const patch = lines
    .slice(start, end)
    .map((line) => (line.length > maxChars ? line.slice(0, maxChars) : line))
    .join('\n')
  return { patch, total: lines.length, offset: start, next: end < lines.length ? end : null }
}

/**
 * Diff output read once and paged from memory a little while: each "Show more" would otherwise
 * run the whole diff again.
 */
export function diffCache(ttlMs = 60_000, max = 8) {
  const entries = new Map<string, { at: number; out: Promise<string> }>()
  return (key: string, offset: number, read: () => Promise<string>): Promise<string> => {
    const now = Date.now()
    for (const [each, entry] of entries) if (now - entry.at > ttlMs) entries.delete(each)
    const known = entries.get(key)
    // the first page is always read again: it is what a refresh shows
    if (known && offset > 0) return known.out
    const out = read()
    out.catch(() => {
      if (entries.get(key)?.out === out) entries.delete(key)
    })
    entries.delete(key)
    entries.set(key, { at: now, out })
    while (entries.size > max) entries.delete(entries.keys().next().value!)
    return out
  }
}
