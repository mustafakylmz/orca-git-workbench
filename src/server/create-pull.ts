// Creating a pull request from a branch that is already pushed. What it would hold is read from GitHub
// itself, so the files named are the ones it gets, whatever this checkout last fetched. It is opened
// with `gh pr create` only when the person confirms, always with `--head`, which keeps gh from pushing
// or forking, and always with `-R`, so the repository is the one the form shows.
import { t } from '../i18n.ts'
import type { CommitFile, CreatedPull, PullPlan, PullTarget } from '../protocol.ts'
import { pushTarget, readStatus } from './changes.ts'
import { git, type RunOptions } from './exec.ts'
import { gh } from './gh.ts'

/** Files the form names at most; GitHub lists no more than this for a comparison. */
export const MAX_PULL_FILES = 300
const TITLE_CHARS = 256
const BODY_CHARS = 60_000
/** Commits the drafted description lists at most. */
const DRAFTED_COMMITS = 20

type Call = (args: string[], options?: RunOptions) => Promise<string>

/** Where a branch is on GitHub: its repository, its name there and the commit last seen there. */
type Head = { repo: string; branch: string; oid: string; local: string }

const slugOf = (remote: string) => /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/i.exec(remote.trim())?.[1] ?? null

/** The branch as it was last pushed, or null: never pushed, not on GitHub, or a detached HEAD. */
export async function pushedHead(dir: string): Promise<Head | null> {
  const { branch, unborn } = await readStatus(dir)
  if (!branch || unborn) return null
  const target = await pushTarget(dir, branch)
  if (!target || target.setUpstream) return null
  const name = target.ref.replace(/^refs\/heads\//, '')
  const [url, oid] = await Promise.all([
    git(dir, 'remote', 'get-url', '--push', target.remote),
    git(dir, 'rev-parse', '--verify', '--quiet', `refs/remotes/${target.remote}/${name}^{commit}`)
  ])
  const repo = url ? slugOf(url) : null
  return repo && oid ? { repo, branch: name, oid, local: branch } : null
}

/** Whether the branch is the one pull requests go into, as the last clone or fetch recorded it. */
export async function isDefaultBranch(dir: string, { branch }: Head): Promise<boolean> {
  const recorded = await git(dir, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD')
  return recorded ? recorded.replace(/^origin\//, '') === branch : ['main', 'master'].includes(branch)
}

const REPOSITORY = `nameWithOwner defaultBranchRef { name }
  refs(refPrefix: "refs/heads/", first: 100, orderBy: { field: ALPHABETICAL, direction: ASC }) { nodes { name } }
  pullRequests(headRefName: $head, states: [OPEN], first: 20) { nodes { number headRepository { nameWithOwner } } }`
const PLAN_QUERY = `
query ($owner: String!, $name: String!, $head: String!, $ref: String!) {
  repository(owner: $owner, name: $name) {
    ${REPOSITORY}
    ref(qualifiedName: $ref) { target { oid } }
    parent { ${REPOSITORY} }
  }
}`

type RawRepository = {
  nameWithOwner: string
  defaultBranchRef: { name: string } | null
  refs: { nodes: { name: string }[] }
  pullRequests: { nodes: { number: number; headRepository: { nameWithOwner: string } | null }[] }
}
type RawPlan = {
  data?: {
    repository: (RawRepository & { ref: { target: { oid: string } } | null; parent: RawRepository | null }) | null
  }
  errors?: { message: string }[]
}
type RawComparison = {
  ahead_by: number
  files?: { filename: string; previous_filename?: string; status: string; additions: number; deletions: number }[]
  commits: { commit: { message: string } }[]
}

const LETTERS: Record<string, string> = { added: 'A', removed: 'D', renamed: 'R', copied: 'C' }
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** One line without control characters, as a title is. */
const oneLine = (text: string) =>
  text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .trim()
    .slice(0, TITLE_CHARS)

/** What the commits say, as a first description: the one commit's own words, or each commit's first line. */
function drafted(commits: RawComparison['commits'], count: number): string {
  const messages = commits.map((each) => each.commit.message.trim()).filter((each) => !/^Merge /.test(each))
  if (messages.length === 1) return messages[0]!.split('\n').slice(1).join('\n').trim()
  const lines = messages.slice(-DRAFTED_COMMITS).map((each) => `- ${each.split('\n')[0]}`)
  return count > lines.length && messages.length > DRAFTED_COMMITS ? ['- …', ...lines].join('\n') : lines.join('\n')
}

export function pullCreator(call: Call = gh) {
  async function targetsOf(head: Head): Promise<{ targets: PullTarget[]; oid: string; raw: RawRepository[] }> {
    const [owner, name] = head.repo.split('/') as [string, string]
    const variables = { query: PLAN_QUERY, owner, name, head: head.branch, ref: `refs/heads/${head.branch}` }
    const args = Object.entries(variables).flatMap(([key, value]) => ['-f', `${key}=${value}`])
    const { data, errors } = JSON.parse(await call(['api', 'graphql', ...args])) as RawPlan
    if (errors?.length) throw new Error(errors.map((each) => each.message).join('; '))
    const own = data?.repository
    if (!own) throw new Error(t('gh.noData'))
    // the remote branch was deleted since the last fetch
    if (!own.ref) throw new Error(t('pull.notPushed', head.local))
    const raw = [own, ...(own.parent ? [own.parent] : [])]
    const targets = raw.map((each, i): PullTarget => {
      const base = each.defaultBranchRef?.name ?? 'main'
      const branches = each.refs.nodes.map((ref) => ref.name)
      return {
        repo: each.nameWithOwner,
        kind: own.parent ? (i === 0 ? 'fork' : 'original') : 'only',
        base,
        branches: branches.includes(base) ? branches : [base, ...branches]
      }
    })
    return { targets, oid: own.ref.target.oid, raw }
  }

  /**
   * What a pull request from this folder's branch would be. A fork's goes to the fork itself until the
   * person picks the repository it was forked from: that choice is never made for them.
   */
  async function plan(dir: string, picked: { target?: string; base?: string } = {}): Promise<PullPlan> {
    const head = await pushedHead(dir)
    if (!head) throw new Error(t('pull.notPushed', (await readStatus(dir)).branch ?? 'HEAD'))
    const { targets, oid, raw } = await targetsOf(head)
    const target = picked.target ? targets.find((each) => same(each.repo, picked.target!)) : targets[0]!
    if (!target) throw new Error(t('pull.noSuchTarget', picked.target!))
    const base = picked.base ?? target.base
    // a name GitHub lists, so it is never an option or a path of our making
    if (!target.branches.includes(base)) throw new Error(t('pull.noSuchBase', base, target.repo))
    const [title, unpushed] = await Promise.all([
      git(dir, 'log', '--no-merges', '--max-count=1', '--format=%s', head.oid),
      git(dir, 'rev-list', '--count', `${head.oid}..HEAD`)
    ])
    const common = {
      targets,
      target: target.repo,
      base,
      head: head.branch,
      headRepo: head.repo,
      headOid: oid,
      title: oneLine(title ?? head.branch),
      unpushed: Number(unpushed) || 0
    }
    const empty = { body: '', files: [], fileCount: 0, commits: 0, existing: null }
    const there = raw.find((each) => each.nameWithOwner === target.repo)!
    const open = there.pullRequests.nodes.find((each) => same(each.headRepository?.nameWithOwner ?? '', head.repo))
    if (open) return { ...common, ...empty, existing: open.number, blocked: t('pull.exists', open.number, target.repo) }
    if (same(target.repo, head.repo) && base === head.branch)
      return { ...common, ...empty, blocked: t('pull.sameBranch', base) }
    const from = headArgument(head, target.repo)
    const path = `repos/${target.repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(from)}?per_page=100`
    const compared = JSON.parse(await call(['api', path])) as RawComparison
    const files: CommitFile[] = (compared.files ?? []).slice(0, MAX_PULL_FILES).map((file) => ({
      path: file.filename,
      from: file.previous_filename ?? null,
      status: LETTERS[file.status] ?? 'M',
      added: file.additions,
      removed: file.deletions
    }))
    return {
      ...common,
      body: drafted(compared.commits, compared.ahead_by),
      files,
      fileCount: files.length,
      commits: compared.ahead_by,
      existing: null,
      blocked: compared.ahead_by === 0 ? t('pull.noCommits', head.branch, base) : null
    }
  }

  /**
   * Opens the pull request the form showed, after asking GitHub again: one that exists by now is answered
   * instead, and a branch that moved since is refused, as it would hold other files than those named.
   */
  async function create(
    dir: string,
    wanted: { target: string; base: string; headOid: string; title: string; body: string; draft: boolean }
  ): Promise<CreatedPull> {
    const title = oneLine(wanted.title)
    if (!title) throw new Error(t('pull.noTitle'))
    const now = await plan(dir, wanted)
    if (now.existing !== null) return { status: 'exists', repo: now.target, number: now.existing }
    if (now.blocked) throw new Error(now.blocked)
    if (now.headOid !== wanted.headOid) throw new Error(t('pull.moved', now.head))
    const head = headArgument({ repo: now.headRepo, branch: now.head }, now.target)
    // each value is glued to its flag, so none can be read as a flag of its own; the description goes in
    // on stdin, and no shell is involved
    const args = ['pr', 'create', `--repo=${now.target}`, `--base=${now.base}`, `--head=${head}`, `--title=${title}`]
    args.push('--body-file=-', ...(wanted.draft ? ['--draft'] : []))
    const options = {
      cwd: dir,
      input: wanted.body.slice(0, BODY_CHARS),
      timeoutMs: 60_000,
      env: { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
      // gh says the reason first and, for one that exists, its address on the next line
      reason: (stderr: string) => stderr.trim() || null
    }
    const said = await call(args, options).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      if (/already exists/i.test(message) && pullIn(message)) return message
      throw error
    })
    const made = pullIn(said)
    if (!made) throw new Error(t('pull.unclear', now.target))
    return { status: /already exists/i.test(said) ? 'exists' : 'created', ...made }
  }

  return { plan, create }
}

/** The branch as gh and GitHub name it from another repository: `owner:branch`. */
const headArgument = (head: { repo: string; branch: string }, target: string) =>
  same(head.repo, target) ? head.branch : `${head.repo.split('/')[0]}:${head.branch}`

function pullIn(text: string): { repo: string; number: number } | null {
  const match = /https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/.exec(text)
  return match ? { repo: match[1]!, number: Number(match[2]) } : null
}
