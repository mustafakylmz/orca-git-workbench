import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { run } from './exec.ts'
import { buildPrompt, cleanMessage, generateCommitMessage, pickAgent, truncateDiff } from './commit-message.ts'

test("Orca's default agent writes the message when it can, else Claude, else Codex", () => {
  assert.equal(pickAgent([{ id: 'claude' }, { id: 'codex', default: true }])?.id, 'codex')
  assert.equal(pickAgent([{ id: 'antigravity', default: true }, { id: 'codex' }, { id: 'claude' }])?.id, 'claude')
  assert.equal(pickAgent([{ id: 'antigravity', default: true }, { id: 'codex' }])?.id, 'codex')
  assert.equal(pickAgent([{ id: 'antigravity', default: true }]), null)
})

test("the answer becomes a message: no fence, preamble, reasoning or subject's period", () => {
  assert.equal(cleanMessage('```\nAdd the picker.\n\nWhy it matters\n```'), 'Add the picker\n\nWhy it matters')
  assert.equal(cleanMessage('Thinking...\n- Fix the push\n'), 'Fix the push')
  assert.equal(cleanMessage('<think>hmm</think>\nRename x\r\n\r\nbody'), 'Rename x\n\nbody')
  assert.equal(cleanMessage('  \n '), '')
})

test("the prompt is Orca's, and a huge diff is cut fairly between its files", () => {
  const prompt = buildPrompt('feat/x', 'M\ta.ts', 'diff --git a/a.ts b/a.ts\n+x')
  assert.match(prompt, /^You are generating a single git commit message\./)
  assert.match(prompt, /Branch: feat\/x\n\nStaged files:\nM\ta\.ts/)
  assert.match(prompt, /```diff\ndiff --git a\/a\.ts b\/a\.ts\n\+x\n```$/)
  const big = `diff --git a/big b/big\n${'+'.repeat(500)}\n`
  const small = 'diff --git a/small b/small\n+tiny\n'
  const cut = truncateDiff(big + small, 200)
  assert.ok(cut.includes('+tiny'))
  assert.match(cut, /diff truncated/)
  assert.equal(truncateDiff(small, 200), small)
})

test('nothing staged writes nothing, and no agent says what to install', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-gh-msg-'))
  await run('git', ['-C', dir, 'init', '-q'])
  await assert.rejects(
    generateCommitMessage(dir, 'main', async () => [{ id: 'claude' }]),
    /Nothing is staged/
  )
  await writeFile(join(dir, 'a.txt'), 'x\n')
  await run('git', ['-C', dir, 'add', 'a.txt'])
  await assert.rejects(
    generateCommitMessage(dir, 'main', async () => [{ id: 'antigravity' }]),
    /Install Claude Code or Codex/
  )
})
