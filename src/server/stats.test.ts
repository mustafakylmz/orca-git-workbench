import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { countLines, diffCache, hunkLines, pageOf, parseNumstat, totalOf } from './stats.ts'

test('numstat counts each file, a rename under its new name and a binary file as unknown', () => {
  const out = ['12\t3\tsrc/a.ts', '-\t-\tlogo.png', '4\t0\t', 'old name.ts', 'new name.ts', ''].join('\0')
  const counts = parseNumstat(out)
  assert.deepEqual(Object.fromEntries(counts), {
    'src/a.ts': { added: 12, removed: 3 },
    'logo.png': { added: null, removed: null },
    'new name.ts': { added: 4, removed: 0 }
  })
  assert.deepEqual(totalOf([...counts.values()]), { added: 16, removed: 3 })
})

test('an untracked file counts its lines as added, a chunk at a time; a binary one is unknown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-gw-stats-'))
  await writeFile(join(dir, 'a.txt'), 'one\ntwo\nthree')
  await writeFile(join(dir, 'b.txt'), 'one\n')
  await writeFile(join(dir, 'c.bin'), Buffer.from([1, 0, 2]))
  await writeFile(join(dir, 'd.txt'), '')
  await writeFile(join(dir, 'e.txt'), 'z\n'.repeat(1_500_000))
  assert.deepEqual(await countLines(join(dir, 'a.txt')), { added: 3, removed: 0 })
  assert.deepEqual(await countLines(join(dir, 'b.txt')), { added: 1, removed: 0 })
  assert.deepEqual(await countLines(join(dir, 'c.bin')), { added: null, removed: null })
  assert.deepEqual(await countLines(join(dir, 'd.txt')), { added: 0, removed: 0 })
  assert.deepEqual(await countLines(join(dir, 'e.txt')), { added: 1_500_000, removed: 0 })
  assert.deepEqual(await countLines(join(dir, 'missing.txt')), {})
})

test('a diff is read a page at a time, never more than a page in one message', () => {
  const head = ['diff --git a/x b/x', 'index 1..2 100644', '--- a/x', '+++ b/x']
  const body = ['@@ -1,5 +1,5 @@', ...Array.from({ length: 9 }, (_, i) => `+line ${i}`)]
  const out = [...head, ...body, ''].join('\n')
  assert.deepEqual(hunkLines(out), body)
  const first = pageOf(out, 0, 4)
  assert.deepEqual(first, { patch: body.slice(0, 4).join('\n'), total: 10, offset: 0, next: 4 })
  const last = pageOf(out, 8, 4)
  assert.deepEqual(last, { patch: body.slice(8).join('\n'), total: 10, offset: 8, next: null })
  // a page stops before it passes the character limit, a line at a time
  const wide = pageOf(out, 0, 100, 20)
  assert.equal(wide.patch, body[0])
  assert.equal(wide.next, 1)
  // one line longer than a page is cut, so even it fits
  const long = pageOf(`@@ -1 +1 @@\n+${'x'.repeat(50)}`, 1, 100, 10)
  assert.deepEqual([long.patch, long.next], ['+xxxxxxxxx', null])
  assert.deepEqual(pageOf('diff --git a/x b/x\nBinary files a/x and b/x differ\n'), {
    patch: null,
    total: 0,
    offset: 0,
    next: null
  })
  assert.deepEqual(pageOf('diff --git a/x b/x\nold mode 100644\nnew mode 100755\n').patch, '')
})

test('a diff is read once for its pages, and again from its first page', async () => {
  const cache = diffCache()
  let reads = 0
  const read = () => Promise.resolve(String(++reads))
  assert.equal(await cache('k', 0, read), '1')
  assert.equal(await cache('k', 40, read), '1')
  assert.equal(await cache('k', 0, read), '2')
  assert.equal(await cache('other', 40, read), '3')
})
