import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { keepMessage } from './message-file.ts'

test('a message is kept word for word for a day, and only messages are ever cleared away', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-gw-kept-'))
  const text = 'line one\n$(x) `y` "z"\r\nson satır\n'
  const first = await keepMessage(text, root)
  assert.equal(await readFile(first.file, 'utf8'), text)
  if (process.platform === 'win32') assert.ok(!first.file.includes('\\'))
  // folders that are not a message's, or hold something else too
  await mkdir(join(root, 'git-workbench-shots'))
  const shared = await keepMessage('old', root)
  await writeFile(join(shared.file, '..', 'mine.txt'), 'x')
  const hour = 3_600_000
  const second = await keepMessage('two', root, Date.now() + 23 * hour)
  assert.equal(await readFile(first.file, 'utf8'), text)
  await keepMessage('three', root, Date.now() + 25 * hour)
  await assert.rejects(readFile(first.file))
  await assert.rejects(readFile(second.file))
  assert.deepEqual(await readdir(join(shared.file, '..')), ['mine.txt'])
  // the one just written, the one with someone's file in it, and the other folder
  assert.equal((await readdir(root)).length, 3)
  await rm(root, { recursive: true })
})
