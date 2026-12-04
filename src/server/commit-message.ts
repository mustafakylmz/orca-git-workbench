// Drafts a commit message from the staged diff the way Orca's Source Control does: the same prompt,
// handed to an agent CLI the person installed, run once without tools, hooks or a saved session.
// Orca offers plugins no text generation of its own, so the agent's CLI is run directly.
import { t } from '../i18n.ts'
import { gitReason, run } from './exec.ts'

/** Orca's budget for the staged patch in the prompt, shared fairly between files. */
export const DIFF_BUDGET = 200_000
const SUMMARY_BUDGET = 6_000

export type AgentSpec = { id: string; label: string; binary: string; args: string[] }

/** The agents whose one-shot mode Orca's own commit messages use, with Orca's flags for them. */
export const AGENTS: AgentSpec[] = [
  {
    id: 'claude',
    label: 'Claude',
    binary: 'claude',
    args: [
      '-p',
      '--output-format',
      'text',
      '--model',
      'sonnet',
      // no tools at all: the prompt carries the diff
      '--tools',
      '',
      '--permission-mode',
      'dontAsk',
      '--strict-mcp-config',
      '--settings',
      '{"disableAllHooks":true}'
    ]
  },
  {
    id: 'codex',
    label: 'Codex',
    binary: 'codex',
    args: ['exec', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only']
  }
]

/** Orca's default agent when it can write one, else the first of these the machine has. */
export function pickAgent(installed: { id: string; default?: boolean }[]): AgentSpec | null {
  const ids = new Set(installed.map((agent) => agent.id))
  const preferred = installed.find((agent) => agent.default)?.id
  return AGENTS.find((agent) => agent.id === preferred) ?? AGENTS.find((agent) => ids.has(agent.id)) ?? null
}

function splitSections(diff: string): string[] {
  const sections: string[] = []
  let start = 0
  let next = diff.indexOf('\ndiff --git ')
  while (next !== -1) {
    sections.push(diff.slice(start, next + 1))
    start = next + 1
    next = diff.indexOf('\ndiff --git ', start)
  }
  sections.push(diff.slice(start))
  return sections
}

/** Cuts a patch to the budget, each file getting an equal share of what the small ones leave. */
export function truncateDiff(diff: string, budget = DIFF_BUDGET): string {
  if (diff.length <= budget) return diff
  const sections = splitSections(diff)
  const sizes = sections.map((section) => section.length)
  const shares = sizes.map(() => 0)
  let active = sizes.map((_, i) => i)
  let left = budget
  while (active.length > 0 && left > 0) {
    const share = Math.floor(left / active.length)
    if (share === 0) break
    active = active.filter((i) => {
      const grant = Math.min(sizes[i]! - shares[i]!, share)
      shares[i]! += grant
      left -= grant
      return shares[i]! < sizes[i]!
    })
  }
  return sections
    .map((section, i) => {
      const limit = shares[i]!
      if (section.length <= limit) return section
      const cut = section.lastIndexOf('\n', limit)
      const kept = section.slice(0, cut > limit / 2 ? cut : limit)
      return `${kept}\n...(diff truncated, ${section.length - kept.length} bytes omitted)\n`
    })
    .join('')
}

/** Orca's commit message prompt, word for word. */
export function buildPrompt(branch: string | null, summary: string, patch: string): string {
  const clippedSummary =
    summary.length > SUMMARY_BUDGET
      ? `${summary.slice(0, SUMMARY_BUDGET)}\n\n[truncated: ${summary.length - SUMMARY_BUDGET} characters omitted]`
      : summary
  return [
    'You are generating a single git commit message.',
    'Return only the commit message text. Do not include a preamble, quotes, or code fences.',
    '',
    'Rules:',
    '- First line: imperative mood, <= 72 chars, no trailing period.',
    '- Optional body: blank line, then short wrapped bullet points or prose explaining WHY.',
    '- Capture the primary user-visible or developer-visible change.',
    '- Use only the staged changes below as context.',
    '- Do not include "Co-authored-by" or other git trailers.',
    '',
    `Branch: ${branch ?? '(detached)'}`,
    '',
    'Staged files:',
    clippedSummary,
    '',
    'Staged patch:',
    '```diff',
    patch.trim()
      ? truncateDiff(patch)
      : '(diff omitted — too large to read; infer the change from the staged file list above)',
    '```'
  ].join('\n')
}

/** The agent's answer as a message: no progress line, reasoning, fence, list marker or trailing period. */
export function cleanMessage(raw: string): string {
  let text = raw.replace(/\r\n?/g, '\n').trim()
  const firstBreak = text.indexOf('\n')
  if (firstBreak !== -1 && /^(generating|thinking)\b|^[.…]+$/i.test(text.slice(0, firstBreak).trim())) {
    text = text.slice(firstBreak + 1).trim()
  }
  const think = /^<think>[\s\S]*?<\/think>/.exec(text)
  if (think) text = text.slice(think[0].length).trim()
  const fenced = /^```[\w-]*\n([\s\S]*?)\n```$/.exec(text)
  if (fenced) text = fenced[1]!.trim()
  text = text.replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, '').trim()
  const lines = text.split('\n')
  const subject = (lines[0] ?? '').trim().replace(/[.]+$/, '').trimEnd()
  const body = lines.slice(1).join('\n').trim()
  if (!subject) return ''
  return body ? `${subject}\n\n${body}` : subject
}

function git(dir: string, args: string[]) {
  return run('git', ['--no-optional-locks', '-C', dir, ...args], { timeoutMs: 30_000, reason: gitReason })
}

/** Orca's own agents, by `orca agent installed`, its default first. */
async function installedAgents(): Promise<{ id: string; default?: boolean }[]> {
  const out = JSON.parse(await run('orca', ['agent', 'installed', '--json'], { timeoutMs: 15_000 })) as {
    result?: { agents?: { id: string; default?: boolean }[] }
  }
  return out.result?.agents ?? []
}

/** Writes a message for what is staged in `dir`; nothing is committed. */
export async function generateCommitMessage(
  dir: string,
  branch: string | null,
  agents: () => Promise<{ id: string; default?: boolean }[]> = installedAgents
): Promise<{ message: string; agent: string }> {
  const [summary, patch] = await Promise.all([
    git(dir, ['diff', '--cached', '--name-status', '--no-color', '-M']),
    git(dir, ['diff', '--cached', '--no-color', '--no-ext-diff', '-M'])
  ])
  if (!summary.trim()) throw new Error(t('git.nothingStaged'))
  const agent = pickAgent(await agents().catch(() => []))
  if (!agent) throw new Error(t('ai.noAgent'))
  const out = await run(agent.binary, agent.args, {
    cwd: dir,
    input: buildPrompt(branch, summary.trim(), patch),
    timeoutMs: 120_000,
    env: { ORCA_AGENT_HOOKS_DISABLED: '1' }
  })
  const message = cleanMessage(out)
  if (!message) throw new Error(t('ai.empty', agent.label))
  return { message, agent: agent.label }
}
