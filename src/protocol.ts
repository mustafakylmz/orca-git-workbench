// The panel <-> worker contract, declared once: the panels and src/worker.ts both read it.

export type Actor = { login: string; avatarUrl: string | null }

export type Reaction = { content: string; count: number; mine: boolean }

export type ThreadComment = {
  id: string
  author: Actor
  /** GitHub's rendered HTML; the panel sanitizes it and loads its images through the worker. */
  body: string
  createdAt: string
  reactions: Reaction[]
}

export type Thread = {
  id: string
  path: string
  line: number | null
  isResolved: boolean
  isOutdated: boolean
  diffHunk: string
  comments: ThreadComment[]
}

export type Commit = { oid: string; short: string; message: string; date: string; url: string; author: Actor }

export type EventTone = 'muted' | 'open' | 'merged' | 'closed' | 'draft' | 'completed' | 'not-planned'

export type TimelineEntry =
  | { kind: 'comment'; id: string; author: Actor; body: string; createdAt: string; url: string; reactions: Reaction[] }
  | {
      kind: 'review'
      id: string
      author: Actor
      body: string
      state: string
      createdAt: string
      url: string
      reactions: Reaction[]
      threads: Thread[]
    }
  | { kind: 'commits'; id: string; commits: Commit[] }
  | {
      kind: 'event'
      id: string
      tone: EventTone
      actor: string | null
      text: string
      createdAt: string
      label: string | null
      link: { title: string; url: string } | null
    }

export type CheckStatus = 'success' | 'failure' | 'pending' | 'queued' | 'skipped' | 'neutral' | 'cancelled'

export type Check = {
  name: string
  workflow: string | null
  status: CheckStatus
  url: string | null
  description: string | null
}

export type MergeMethod = 'MERGE' | 'SQUASH' | 'REBASE'

export type ReviewerState = 'REQUESTED' | 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED'

/** A pull request or issue named from the other side: the issues a PR closes, the PRs that close an issue. */
export type LinkedItem = {
  kind: 'pr' | 'issue'
  repo: string
  number: number
  title: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  isDraft: boolean
  stateReason: string | null
}

/** A pull request or issue an agent's conversation named, with when the panel first saw it. */
export type Mention = LinkedItem & { seenAt: number }

/** A question an agent is waiting on, with the pull requests and issues its wording names. */
export type AgentQuestion = { terminalId: string; askedAt: number; text: string; items: LinkedItem[] }

export type PullRequest = {
  id: string
  repo: string
  number: number
  title: string
  url: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  isDraft: boolean
  createdAt: string
  author: Actor
  body: string
  reactions: Reaction[]
  baseRefName: string
  headRefName: string
  headOid: string | null
  additions: number
  deletions: number
  changedFiles: number
  commitCount: number
  mergeable: string
  mergeStateStatus: string
  reviewDecision: string | null
  viewerCanUpdate: boolean
  viewerCanMergeAsAdmin: boolean
  autoMerge: { method: MergeMethod; by: string | null } | null
  mergedAt: string | null
  mergedBy: string | null
  labels: { name: string; color: string }[]
  assignees: Actor[]
  reviewers: { name: string; state: ReviewerState }[]
  checks: Check[]
  mergeMethods: MergeMethod[]
  defaultMergeMethod: MergeMethod
  autoMergeAllowed: boolean
  /** The issues this PR closes when it merges. */
  closingIssues: LinkedItem[]
  timeline: TimelineEntry[]
  /** Every review thread, unresolved first, for the Threads tab and the blocker count. */
  threads: Thread[]
  /** The header of a first paint: the timeline and threads are still on their way. */
  partial: boolean
}

export type Issue = {
  id: string
  repo: string
  number: number
  title: string
  url: string
  state: 'OPEN' | 'CLOSED'
  /** COMPLETED or NOT_PLANNED once closed. */
  stateReason: string | null
  createdAt: string
  author: Actor
  body: string
  reactions: Reaction[]
  labels: { name: string; color: string }[]
  assignees: Actor[]
  /** The pull requests that close it when they merge. */
  linkedPulls: LinkedItem[]
  timeline: TimelineEntry[]
}

export type IssueAction =
  | { kind: 'comment'; body: string }
  | { kind: 'close'; reason: 'completed' | 'not planned'; body: string }
  | { kind: 'reopen' }
  | { kind: 'react'; subjectId: string; content: string; add: boolean }

/**
 * What `workspace.changed` tells the panel about the focused workspace; the worker finds its folder
 * from it. A bot's workspace has an id and a name only: no branch, and a chat instead of terminals.
 */
export type WorkspaceRef = {
  id: string | null
  branch: string
  displayName: string
  terminalIds: string[]
  /**
   * The focused chat's Orca session, when Orca names it (`activeAgent`, newer than host API 1.10).
   * Absent on an Orca that does not: a bot's chats then all read as its one home workspace.
   */
  chat?: string | null
}

/** One of a bot's chats, as `orca bot chats` names it. */
export type BotChat = { id: string; title: string; home: boolean }

/** A pull request a bot's work or items link, with where it came from. */
export type BotPull = LinkedItem & {
  url: string
  /** The worker's workspace or the item that links it. */
  via: string
  /** The chat that started the worker or owns the item; null when Orca does not say. */
  chat: string | null
  /** It came from the chat Orca has focused. */
  thisChat: boolean
  /** A worker on a paired server: its worktree is not on this machine. */
  server: string | null
}

/** A worker a bot started, as `orca bot work list` shows it. */
export type BotWorker = { name: string; state: string; chat: string | null; server: string | null }

/**
 * The bot the focused workspace belongs to: its home (one of its chats is focused), or a worktree
 * one of its workers works in. Null for any other workspace.
 */
export type BotContext = {
  bot: { id: string; name: string }
  role: 'home' | 'worker'
  /** Orca names the focused chat, so repositories, pull requests and mentions follow it. */
  chatFocus: boolean
  /** The focused chat, when Orca names it and it is one of the bot's. */
  chat: BotChat | null
  /** The GitHub repositories of the projects the bot links, in its order. */
  repos: string[]
  /** What the bot's work and items link, the focused chat's first, open before settled. */
  pulls: BotPull[]
  /** On a worker's worktree: that worker. */
  worker: BotWorker | null
}

/** An agent in a terminal as Orca reports it; `blocked` and `waiting` both mean it needs a person. */
export type AgentRunState = 'working' | 'blocked' | 'waiting' | 'done'

/** An agent of a worktree a question can be typed to. */
export type AskRecipient = { terminalId: string; label: string; state: AgentRunState }

/** Who "Fix with agent" can hand the message to. */
export type FixRecipient =
  | {
      kind: 'terminal'
      key: string
      terminalId: string
      /** The workspace its state is read from again when sending; null for the focused one. */
      workspaceId: string | null
      label: string
      state: AgentRunState
    }
  | { kind: 'bot'; key: string; botId: string; chatId: string | null; label: string }

/**
 * The cheap question asked every few seconds: which PR the branch has and a fingerprint of what
 * would change on screen. The worker decides when it actually needs GitHub to answer it.
 */
export type Probe =
  | {
      status: 'found'
      repo: string
      number: number
      fingerprint: string
      nextCheckMs: number
      /** When GitHub was last read for this answer, which may come from the worker's memory. */
      checkedAt: number
      /** The workspace is the repository's main checkout, which Orca never deletes. */
      mainCheckout?: boolean
      /** On a worktree's first probe, the PR's full page from the same round trip. */
      page?: PullRequest
    }
  | {
      status: 'none'
      reason: string
      branch: string | null
      repo: string | null
      nextCheckMs: number
      checkedAt: number
    }

/** The workspace's own PR, or one picked from a list. */
export type ProbeTarget = { kind: 'workspace'; workspace: WorkspaceRef } | { kind: 'pr'; repo: string; number: number }

export type ChangedFile = {
  filename: string
  previousFilename: string | null
  status: string
  additions: number
  deletions: number
  hasPatch: boolean
}

export type Action =
  | { kind: 'merge'; method: MergeMethod; headOid: string | null; admin: boolean }
  | { kind: 'enableAutoMerge'; method: MergeMethod }
  | { kind: 'disableAutoMerge' }
  | { kind: 'ready' }
  | { kind: 'draft' }
  | { kind: 'close' }
  | { kind: 'reopen' }
  | { kind: 'updateBranch'; rebase: boolean }
  | { kind: 'comment'; body: string }
  | { kind: 'review'; event: 'approve' | 'request-changes' | 'comment'; body: string }
  | { kind: 'reply'; threadId: string; body: string }
  | { kind: 'resolve'; threadId: string; resolved: boolean }
  | { kind: 'react'; subjectId: string; content: string; add: boolean }

export type FixTarget =
  { kind: 'conflicts' } | { kind: 'checks' } | { kind: 'threads' } | { kind: 'thread'; threadId: string }

export type InboxItem = {
  kind: 'pr' | 'issue'
  repo: string
  number: number
  title: string
  url: string
  author: string
  updatedAt: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  /** An issue closed as COMPLETED or NOT_PLANNED. */
  stateReason: string | null
  comments: number
  isDraft: boolean
  headRefName: string | null
  /** The PR's head lives in the same repository, so a worktree can check its branch out. */
  sameRepo: boolean
  checks: 'success' | 'failure' | 'pending' | 'none'
  reviewDecision: string | null
  /** The repository is an Orca project on this machine, so the PR can open in a workspace. */
  inOrca: boolean
}

export type InboxSection = { total: number; items: InboxItem[]; viewAllUrl: string }

export type Inbox = { login: string; review: InboxSection; mine: InboxSection; issues: InboxSection }

export type PullState = 'open' | 'closed'

export type ListKind = 'pr' | 'issue'

export type RepoPulls = { open: number; closed: number; items: InboxItem[]; viewAllUrl: string }

/** Where a file's change sits, as Git's own status groups it. */
export type ChangeArea = 'conflict' | 'staged' | 'unstaged' | 'untracked'

/**
 * One row of the working tree's changes. A file staged and then edited again has a row in both
 * areas, as Orca's Source Control shows it. `status` is Git's letter: M, A, D, R, C, T, U or ?.
 */
export type WorkingChange = {
  area: ChangeArea
  path: string
  from: string | null
  status: string
  /**
   * An untracked file inside a folder Git does not track at all: the folder, ending in `/`. The
   * panel lists such a folder as one row with its files under it.
   */
  folder?: string
  /**
   * An untracked folder that is a Git checkout of its own, a worktree or a repository nested in
   * this one: never the user's edits here, and staging it would record an embedded repository.
   * `files` is how many files that checkout tracks, null when it could not be read.
   */
  nested?: { kind: 'worktree' | 'repo'; files: number | null }
  /** Staged, then edited again: the file has a row in both areas, and the next commit takes only the staged part. */
  split?: true
  /** When the file was last written on disk, when asked for; a deleted file has no such time. */
  writtenAt?: number
  /** Other worktrees with uncommitted edits of this file, by their place in the tree's `alsoIn`. */
  alsoIn?: number[]
} & Partial<LineCounts>

/** Lines a change adds and removes, as `git diff --numstat` counts them; null for a binary file. */
export type LineCounts = { added: number | null; removed: number | null }

/**
 * One page of a diff: its hunks from line `offset`, `total` lines in all, and where the next page
 * starts (null on the last). `patch` is null when Git has no text diff (a binary file).
 */
export type DiffPage = { patch: string | null; total: number; offset: number; next: number | null }

/** What an agent does in a worktree: works, or waits for a person's answer or approval. */
export type AgentState = 'working' | 'waiting'

/** The focused workspace's working tree: its branch, how far it is from its upstream, and its changes. */
export type WorkingTree = {
  status: 'ready'
  /** The folder the changes are read in, as the workspace or the bot's project names it. */
  dir: string
  /** The Orca project the folder belongs to, shown beside the branch in the header. */
  project: string | null
  /** Null on a detached HEAD. */
  branch: string | null
  /** The short commit a detached HEAD points at, or null before the first commit. */
  head: string | null
  upstream: string | null
  ahead: number
  behind: number
  /** The branch has no commit yet: unstaging then removes files from the index. */
  unborn: boolean
  /** The remote a branch without upstream is pushed to, when there is one. */
  pushRemote: string | null
  changes: WorkingChange[]
  /** More changes than the panel lists: the rest are left out. */
  truncated: boolean
  /** The repository's stashes; every worktree of it shares them. */
  stashes: StashEntry[]
  /** The worktrees of the same repository that have uncommitted edits of a file listed here. */
  alsoIn?: { dir: string; name: string }[]
  /** Where an agent works or waits, among this folder and the others the picker lists; one Orca says nothing of is left out. */
  agents?: { dir: string; state: AgentState }[]
  checkedAt: number
}

/** A stash, named by its commit: its `stash@{n}` place moves whenever another one is added. */
export type StashEntry = { oid: string; branch: string | null; message: string; date: string }

/** One file of a stash; `holder` is the commit its diff is read from, as untracked files sit in one of their own. */
export type StashFile = CommitFile & { holder: string }

/** What a stash holds; `fileCount` counts the files past the list's limit too. */
export type StashContents = { files: StashFile[]; fileCount: number }

export type LocalBranch = { name: string; current: boolean; checkedOutAt: string | null }

/**
 * What a branch switch did: switched; nothing, as the branch is the one shown; nothing, as another
 * worktree has the branch checked out (Git allows it in one only), the panel shows that worktree
 * instead; or nothing, as the uncommitted changes would be overwritten, and only stashing them first
 * switches.
 */
export type SwitchOutcome =
  | { status: 'switched'; message: string }
  | { status: 'current' }
  | { status: 'elsewhere'; dir: string }
  | { status: 'blocked'; files: string[] }

/**
 * A folder the Changes tab can show: one of the project's worktrees, its main checkout included.
 * The picker in the header lists them, the most recently changed first.
 */
export type ChangeTarget = {
  dir: string
  project: string
  /** Null on a detached HEAD. */
  branch: string | null
  /** The workspace's name in Orca's sidebar. */
  name: string
  /** Files with uncommitted changes; null when the folder is no checkout of its own or Git could not read it. */
  changes: number | null
  /** When a changed file was last written, else when the last commit was made. */
  changedAt: number | null
  /** The workspace Orca has focused. */
  focused: boolean
  /** The project's own checkout rather than a worktree beside it. */
  main: boolean
  /** A worktree one of the bot's workers works in. */
  worker?: BotWorker | null
}

export type CommitRow = {
  oid: string
  short: string
  author: string
  date: string
  subject: string
  /** Lines and files the commit changed against its first parent, when they were counted. */
  added?: number
  removed?: number
  files?: number
}

/** One file of a commit, compared with its first parent. */
export type CommitFile = { path: string; from: string | null; status: string } & Partial<LineCounts>

/** The bot work a branch's worktree belongs to: the bot, its worker's workspace, state and chat. */
export type BranchOwner = { bot: string; worker: string; state: string; chat: string | null }

/** A worktree a branch is checked out in, with what it has not committed. */
export type BranchWorktree = { dir: string; name: string; changes: number; added: number; removed: number }

/** A local branch beside the base the Changes tab shows, as it stands against that base. */
export type BranchSummary = {
  name: string
  tip: string
  /** Commits on the branch not on the base, and on the base not on the branch. */
  ahead: number
  behind: number
  /** What merging it would bring: the diff from where it left the base. */
  added: number
  removed: number
  files: number
  /** Its newest commit. */
  date: string | null
  subject: string
  worktree: BranchWorktree | null
  owner: BranchOwner | null
}

/** A merged branch's worktree: its folder and its name in Orca's sidebar. */
export type MergedWorktree = { branch: string; dir: string; name: string }

/** Whether such a worktree can be removed: every reason against it, or none and what goes with it. */
export type RemovalCheck = {
  blockers: string[]
  /** Folders of dependencies and builds in it, which can be made again. */
  extras: string[]
  /** The main branch all its commits are in. */
  main: string | null
}

/** Every other branch and worktree of the repository, against the branch the shown folder is on. */
export type BranchOverview = {
  base: string
  baseHead: string
  branches: BranchSummary[]
  /** Branches left out: fully merged, with nothing uncommitted. */
  merged: number
  /** Those of them that still have a worktree, never the project's own checkout. */
  mergedWorktrees: MergedWorktree[]
  /** More branches than listed. */
  truncated: boolean
}

/** One branch opened: its commits not on the base, its files against the base, and its worktree's uncommitted changes. */
export type BranchDetail = {
  name: string
  commits: CommitRow[]
  commitsMore: boolean
  files: CommitFile[]
  filesTruncated: boolean
  /** Its worktree's uncommitted changes; null when no worktree has it checked out. */
  uncommitted: WorkingChange[] | null
  worktree: string | null
}

/** What merging one branch would do, as the dry run found it. */
export type MergeStep = {
  branch: string
  tip: string
  /** `merge` merges cleanly, `conflict` is skipped, `merged` has nothing left to bring. */
  outcome: 'merge' | 'conflict' | 'merged'
  conflicts: string[]
  commits: CommitRow[]
  commitCount: number
  files: CommitFile[]
  added: number
  removed: number
}

/** The merge preview: each branch in order, what is left out, and what stops the merge. */
export type MergePlan = {
  base: string
  baseHead: string
  steps: MergeStep[]
  /** Worktrees of the branches with uncommitted changes, which are never merged. */
  uncommitted: { branch: string; worktree: string; changes: number }[]
  /** Why nothing can be merged now, such as uncommitted changes on the base. */
  blocked: string | null
}

/** The last merge the panel made in a folder, which one click takes back while nothing came after it. */
export type MergeUndo = { base: string; before: string; after: string; merged: string[]; at: number }

/** What Sync found when the branch and its upstream both have new commits, before anything is combined. */
export type SyncPlan = {
  base: string
  baseHead: string
  upstream: string
  /** The upstream's commit, as the fetch just brought it. */
  tip: string
  /** Commits only this branch has, and commits only the upstream has. */
  mine: number
  theirs: number
  /** The files the upstream changed since the two parted; `fileCount` counts those past the list's limit too. */
  files: CommitFile[]
  fileCount: number
  /** Both sides changed the same place: nothing can be combined here, and `conflicts` names the files. */
  conflict: boolean
  conflicts: string[]
  /** Why nothing can be combined now, such as uncommitted changes. */
  blocked: string | null
}

/** What Sync did: pushed, brought commits in or nothing; or a preview, as both sides have new commits. */
export type SyncOutcome = { status: 'done'; message: string } | { status: 'preview'; plan: SyncPlan }

/** The branch's commits around its upstream, as Orca's Source Control graph shows them. */
export type BranchCommits = {
  /** On the branch, not on its upstream (or on no remote at all when it has none). */
  outgoing: CommitRow[]
  /** On the upstream, not on the branch, as the last fetch left it. */
  incoming: CommitRow[]
  /** The branch's newest commits past the outgoing ones. */
  recent: CommitRow[]
  outgoingMore: boolean
  incomingMore: boolean
  /** The upstream they are counted against; null when the branch has none. */
  against: string | null
}

/** A repository a pull request can go to: the branch's own, or for a fork also the one it was forked from. */
export type PullTarget = {
  repo: string
  kind: 'only' | 'fork' | 'original'
  /** Its default branch, and its branches by name. */
  base: string
  branches: string[]
}

/** What a pull request from the folder's pushed branch would be, before it is opened. */
export type PullPlan = {
  targets: PullTarget[]
  target: string
  base: string
  head: string
  headRepo: string
  /** The branch's commit on GitHub now: the pull request is refused when it moved before it is opened. */
  headOid: string
  title: string
  body: string
  files: CommitFile[]
  fileCount: number
  commits: number
  /** Commits only on this computer, which it will not hold. */
  unpushed: number
  /** The open pull request this branch already has there. */
  existing: number | null
  /** Why none can be opened so. */
  blocked: string | null
}

export type CreatedPull = { status: 'created' | 'exists'; repo: string; number: number }

export type WorkingTreeAnswer = WorkingTree | { status: 'none'; reason: string }

export type ChangeAction =
  /** `nested` must be true to stage a nested worktree or repository, which Git records as an embedded repository. */
  | { kind: 'stage'; paths: string[]; nested?: boolean }
  | { kind: 'unstage'; paths: string[] }
  /** Throws away unstaged edits of tracked files and deletes untracked ones; never touches what is staged. */
  | { kind: 'discard'; paths: string[] }
  /** `amend` rewrites the last commit, refused once it is on a remote; `push` pushes right after. */
  | { kind: 'commit'; message: string; amend?: boolean; push?: boolean }
  | { kind: 'push' }
  | { kind: 'pull' }
  | { kind: 'fetch' }
  /** Stashes every change, untracked files included. */
  | { kind: 'stash'; message: string }
  | { kind: 'stashPop'; oid: string }
  | { kind: 'stashDrop'; oid: string }
  | { kind: 'createBranch'; name: string }

/**
 * Which folder a Changes request is about: the one picked in the header, or null for the
 * workspace's own (a bot's home: its first project's checkout). The worker accepts only folders
 * its own list of targets holds.
 */
/** A commit message not committed yet, and the agent that wrote it when one did. */
export type CommitDraft = { message: string; generatedBy: string | null }

/** The tab the panel was left on: Changes, or the pull requests and issues. */
export type SavedView = 'changes' | 'pulls' | null

export type ChangesScope = { workspace: WorkspaceRef; dir: string | null }

type PrRef = { repo: string; number: number }

declare module 'orca' {
  interface PluginRequests {
    /** Orca's UI language as the panel reads it: the worker writes its notices and errors in it. */
    'locale.set': { input: { locale: string }; output: null }
    /** `maxAgeMs` tightens the usual pace once: what the user comes back to should not be a minute old. */
    'pr.probe': { input: { target: ProbeTarget; force: boolean; maxAgeMs: number | null }; output: Probe }
    /** A repository's pull requests or issues, like its Pull requests and Issues pages on GitHub. */
    'repo.list': { input: { repo: string; state: PullState; kind: ListKind }; output: RepoPulls }
    'issue.get': { input: PrRef; output: Issue }
    'issue.action': { input: PrRef & { action: IssueAction }; output: { message: string } }
    /** The page with the fingerprint of the state it shows, which a cached page can be behind. */
    'pr.get': { input: PrRef; output: { pr: PullRequest; fingerprint: string | null } }
    /** The worktree's PR as the worker last fetched it, at any age, to draw before the probe answers. */
    'pr.cached': { input: { workspace: WorkspaceRef }; output: { pr: PullRequest; fingerprint: string } | null }
    /** Loads, in the background, the PR of every worktree on a branch, so switching to one is instant. */
    'pr.prefetch': { input: Record<string, never>; output: { started: boolean } }
    'pr.files': { input: PrRef; output: { files: ChangedFile[]; truncated: boolean } }
    'pr.patch': { input: PrRef & { filename: string }; output: { patch: string | null } }
    'pr.action': { input: PrRef & { action: Action }; output: { message: string } }
    /** Drafts the message "Fix with agent" sends, with the failing logs or the review comments it needs. */
    'pr.fixPrompt': { input: PrRef & { target: FixTarget }; output: { text: string } }
    /** One image of a description or comment, as a data URL: the panel itself has no network. */
    'pr.image': { input: { url: string }; output: { dataUrl: string } }
    /** Opens a file of the workspace's worktree in Orca's editor, at a line when given. */
    'file.open': { input: { workspace: WorkspaceRef; path: string; line: number | null }; output: { opened: boolean } }
    /** Reads what the worktree's terminals show and returns the PRs and issues named there so far. */
    'mentions.scan': { input: { workspace: WorkspaceRef }; output: { mentions: Mention[] } }
    /** The questions the worktree's agents are waiting on that name a pull request or an issue. */
    'questions.get': { input: { workspace: WorkspaceRef }; output: { questions: AgentQuestion[] } }
    /** Removes the workspace's worktree from Orca once its PR is merged; never the repository's main checkout. */
    'workspace.remove': { input: { workspace: WorkspaceRef }; output: null }
    /** The agent working on a PR: a terminal of the worktree on its branch, the one asking about it first. */
    'pr.agent': { input: PrRef & { headRefName: string }; output: { terminalId: string | null; asking: boolean } }
    /** Shows that agent's workspace and terminal tab in Orca. */
    'agent.open': { input: { terminalId: string }; output: { opened: boolean } }
    /** The agents in terminals of the picked folder, the one at work or last active first. */
    'ask.recipients': { input: ChangesScope; output: { recipients: AskRecipient[] } }
    /**
     * Types a question to one of them. Not sent when its state is no longer the one the person saw, nor
     * ever while it waits for an answer, which the message would be taken for: the answer says its state.
     */
    'ask.send': {
      input: ChangesScope & { terminalId: string; text: string; seen: AgentRunState; paths: string[] }
      output: { sent: boolean; state: AgentRunState }
    }
    /** Shows the agent of one of the folders the picker lists: its terminal, or its workspace for a chat. */
    'agent.openIn': { input: ChangesScope; output: { opened: boolean } }
    /** Types a fix to an agent still in the state the person saw (`seen`), never to one that waits for an answer. */
    'agent.send': {
      input: { terminalId: string; workspaceId: string | null; text: string; seen: AgentRunState }
      output: { sent: boolean; state: AgentRunState }
    }
    'inbox.get': { input: { force: boolean }; output: Inbox }
    /** Reveals the worktree already on the PR's branch, or creates one that checks it out. */
    'inbox.open': { input: { repo: string; number: number }; output: { message: string } }
    /** The folders the Changes tab can show for the workspace, and the one it shows unless another is picked. */
    'changes.targets': {
      input: { workspace: WorkspaceRef }
      output: { targets: ChangeTarget[]; selected: string | null }
    }
    /** The picked folder's branch and uncommitted changes, read with `git status`. */
    'changes.get': { input: ChangesScope & { ages?: boolean }; output: WorkingTreeAnswer }
    /** Looks for everything that speaks against removing a merged branch's worktree. Changes nothing. */
    'worktree.check': { input: ChangesScope & { branch: string; target: string }; output: RemovalCheck }
    /** Looks again, then removes that one worktree, never by force; refused with the reasons otherwise. */
    'worktree.remove': { input: ChangesScope & { branch: string; target: string }; output: { message: string } }
    /** Whether the folder's branch is pushed and has no pull request, so one can be offered. */
    'pull.offer': { input: ChangesScope; output: { offer: boolean } }
    /** What a pull request from it would be; `target` and `base` are the repository's default unless picked. */
    'pull.plan': { input: ChangesScope & { target?: string; base?: string }; output: PullPlan }
    /** Opens it with `gh pr create`, once confirmed, if the branch is still the one the plan showed. Never pushes. */
    'pull.create': {
      input: ChangesScope & {
        target: string
        base: string
        headOid: string
        title: string
        body: string
        draft: boolean
      }
      output: CreatedPull
    }
    /** One change's diff; null when Git has no text diff for it (a binary file). */
    'changes.diff': {
      input: ChangesScope & { area: ChangeArea; path: string; offset?: number }
      output: DiffPage
    }
    /** Opens a change's diff in Orca's own diff tab, in the main area; a conflict opens the file. */
    'changes.openDiff': { input: ChangesScope & { area: ChangeArea; path: string }; output: { opened: boolean } }
    /** Stages, unstages, discards, commits, pushes, pulls, stashes or creates a branch in the picked folder. */
    'changes.action': { input: ChangesScope & { action: ChangeAction }; output: { message: string } }
    /** Takes the last commit back into staged changes; `draft` is its message, for the commit box. Never once pushed. */
    'changes.undoCommit': { input: ChangesScope; output: { message: string; draft: string } }
    /** The files a stash holds, untracked ones included; each diff is read as a commit's. */
    'changes.stashFiles': { input: ChangesScope & { oid: string }; output: StashContents }
    /** Switches the picked folder to a local branch, stashing its changes first only when `stash` asks. */
    'changes.switchBranch': { input: ChangesScope & { name: string; stash?: boolean }; output: SwitchOutcome }
    /** The outgoing, incoming and recent commits of the picked folder's branch. */
    'changes.commits': { input: ChangesScope; output: BranchCommits }
    'changes.commitFiles': {
      input: ChangesScope & { oid: string }
      output: { files: CommitFile[]; truncated: boolean }
    }
    'changes.commitDiff': {
      input: ChangesScope & { oid: string; path: string; offset?: number }
      output: DiffPage
    }
    /** The repository's other branches and worktrees against the shown folder's branch. */
    'branches.list': { input: ChangesScope; output: BranchOverview }
    'branches.detail': { input: ChangesScope & { name: string }; output: BranchDetail }
    /** One file of a branch against the base, from where the branch left it. */
    'branches.diff': { input: ChangesScope & { name: string; path: string; offset?: number }; output: DiffPage }
    /** One uncommitted change in the worktree a branch is checked out in. */
    'branches.worktreeDiff': {
      input: ChangesScope & { name: string; area: ChangeArea; path: string; offset?: number }
      output: DiffPage
    }
    /** A dry run of merging these branches, in order, into the shown folder's branch: nothing is written. */
    'merge.plan': { input: ChangesScope & { names: string[] }; output: MergePlan }
    /** Merges the branches the preview showed, if nothing moved since; a conflicting one is skipped. */
    'merge.run': {
      input: ChangesScope & { baseHead: string; tips: { branch: string; tip: string }[] }
      output: { message: string; undo: MergeUndo | null }
    }
    /** Fetches, then pushes or fast-forwards; when both sides have new commits, answers a preview and changes nothing. */
    'sync.start': { input: ChangesScope; output: SyncOutcome }
    /** Combines what the preview showed in one local merge commit, if neither side moved since; never pushes. */
    'sync.combine': {
      input: ChangesScope & { plan: Pick<SyncPlan, 'base' | 'baseHead' | 'upstream' | 'tip'> }
      output: { undo: MergeUndo }
    }
    /** What the upstream changed in one file the preview lists. */
    'sync.diff': { input: ChangesScope & { tip: string; path: string; offset?: number }; output: DiffPage }
    /** The last merge that can still be taken back, or takes it back. */
    'merge.undo': {
      input: ChangesScope & { run?: boolean }
      output: { message: string | null; undo: MergeUndo | null }
    }
    'changes.branches': { input: ChangesScope; output: { branches: LocalBranch[] } }
    /** Drafts a commit message from what is staged, with an agent CLI the person installed. */
    'changes.generateMessage': { input: ChangesScope; output: { message: string; agent: string } }
    /** The commit message being written for the picked folder, kept until it is committed. */
    'changes.draft': {
      input: ChangesScope & { set?: CommitDraft }
      output: CommitDraft
    }
    /** The bot the focused workspace belongs to, and the pull requests its work and items link. */
    'bot.context': { input: { workspace: WorkspaceRef }; output: BotContext | null }
    /** Who can take a pull request's fix: the agents of its worktree, and in a bot's context the bot. */
    'fix.recipients': {
      input: PrRef & { workspace: WorkspaceRef; headRefName: string }
      output: { recipients: FixRecipient[] }
    }
    /** Hands a fix to a bot, in the chat that owns the pull request's item or its Home chat. */
    'bot.handoff': {
      input: PrRef & { workspace: WorkspaceRef; headRefName: string; key: string; text: string }
      output: { message: string }
    }
    /** Which view the panel showed last, so it opens there again. */
    'ui.view': { input: { set?: SavedView }; output: { view: SavedView } }
    /** Whether changed files are listed newest first, kept from one time to the next. */
    'ui.newestFirst': { input: { set?: boolean }; output: { on: boolean } }
    /** Opens a file of the picked folder in Orca's editor. */
    'changes.open': { input: ChangesScope & { path: string }; output: { opened: boolean } }
  }
  interface PluginPanelEvents {
    /** An agent asked a question, or one was answered: the panel reads its worktree's again. */
    'questions.changed': Record<string, never>
  }
}
