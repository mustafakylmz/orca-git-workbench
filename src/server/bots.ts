// Orca bots: a bot's home is a folder workspace holding its bot.json, where all of its chats run;
// the workers it starts work in worktrees of any project. No host method lists a bot's chats, work
// or items, so `orca bot chats|work list|item list` do, read-only.
import type { BotChat, BotContext, BotPull, BotWorker, LinkedItem, WorkspaceRef } from '../protocol.ts'
import { run } from './exec.ts'
import type { Ref, ReferenceBook } from './mentions.ts'

const PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)/i
const PR_REF = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/

/** `owner/repo#N` or a pull request's URL; anything else is no pull request. */
export function prRefOf(text: string | null | undefined): Ref | null {
  if (!text) return null
  const match = PR_URL.exec(text) ?? PR_REF.exec(text)
  return match ? { repo: match[1]!, number: Number(match[2]) } : null
}

/**
 * A bot as its bot.json names it; null when there is no such file or it is no JSON object. An id
 * or name missing reads as empty: its projects still count, its work cannot be listed.
 */
export function botOfJson(text: string): { id: string; name: string; projects: string[] } | null {
  try {
    const raw = JSON.parse(text) as { id?: unknown; name?: unknown; skillProjects?: unknown } | null
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const projects = Array.isArray(raw.skillProjects)
      ? raw.skillProjects.filter((id): id is string => typeof id === 'string')
      : []
    return {
      id: typeof raw.id === 'string' ? raw.id : '',
      name: typeof raw.name === 'string' ? raw.name : '',
      projects
    }
  } catch {
    return null
  }
}

/**
 * The folder of a workspace the CLI names `<project>::<path>`. The plugin host names the same
 * workspace otherwise (`identity:…`), so the two meet by path.
 */
export function pathOfWorkspaceId(id: string | null | undefined): string | null {
  const at = id ? id.indexOf('::') : -1
  if (!id || at < 0) return null
  return id.slice(at + 2).split('::')[0] || null
}

/** A worker as the bot's work list gives it, with the folder of the workspace it works in. */
export type WorkRow = BotWorker & { path: string | null; pr: Ref | null; startedAt: number }
/** An item with the chat that owns it and the pull requests it links. */
export type ItemRow = { number: number; title: string; chatId: string | null; prs: Ref[]; updatedAt: number }

type RawWork = {
  items?: {
    state?: string
    workspace?: string | null
    server?: string | null
    pr?: { url?: string } | null
    startedAt?: number
    source?: { title?: string } | null
  }[]
  workspaces?: { id?: string; name?: string }[]
}

/** `orca bot work list --json`: each worker, the workspace it works in by id, and its pull request. */
export function parseWork(raw: RawWork): WorkRow[] {
  const ids = new Map<string, string>()
  for (const each of raw.workspaces ?? []) {
    if (each.id && each.name && !ids.has(each.name)) ids.set(each.name, each.id)
  }
  return (raw.items ?? []).map((item) => ({
    name: item.workspace ?? '',
    state: item.state ?? '',
    chat: item.source?.title ?? null,
    server: item.server ?? null,
    path: item.server ? null : pathOfWorkspaceId(ids.get(item.workspace ?? '')),
    pr: prRefOf(item.pr?.url),
    startedAt: item.startedAt ?? 0
  }))
}

type RawItems = {
  items?: {
    number?: number
    title?: string
    chat?: { id?: string } | null
    links?: { kind?: string; ref?: string; pr?: { url?: string } | null }[]
    updatedAt?: number
  }[]
}

/** `orca bot item list --json`: each item, the chat that owns it and the pull requests it links. */
export function parseItems(raw: RawItems): ItemRow[] {
  return (raw.items ?? []).flatMap((item) => {
    if (typeof item.number !== 'number') return []
    const prs = (item.links ?? []).flatMap((link) => {
      const ref = prRefOf(link.pr?.url) ?? (link.kind === 'pr' ? prRefOf(link.ref) : null)
      return ref ? [ref] : []
    })
    return [
      {
        number: item.number,
        title: item.title ?? '',
        chatId: item.chat?.id ?? null,
        prs,
        updatedAt: item.updatedAt ?? 0
      }
    ]
  })
}

/** `orca bot chats --json`. */
export function parseChats(raw: {
  chats?: { id?: string; title?: string; home?: boolean; closed?: boolean }[]
}): BotChat[] {
  return (raw.chats ?? []).flatMap((chat) =>
    chat.id && !chat.closed ? [{ id: chat.id, title: chat.title ?? '', home: chat.home === true }] : []
  )
}

/**
 * A chat's title as the work list spells it: it drops quotes and some punctuation that
 * `orca bot chats` keeps, so titles are compared by their letters and digits only.
 */
export const sameTitle = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const plain = (text: string) =>
    text
      .normalize('NFC')
      .toLocaleLowerCase('tr')
      .replace(/[^\p{L}\p{N}]+/gu, '')
  return !!a && !!b && plain(a) === plain(b)
}

const keyOf = (ref: Ref) => `${ref.repo.toLowerCase()}#${ref.number}`

type Source = {
  ref: Ref
  via: string
  chat: string | null
  chatId: string | null
  server: string | null
  at: number
}

/**
 * The pull requests a bot's work and items link, once each: the focused chat's first, then the
 * open ones, then the most recent. A worker's chat is named by title, an item's by id.
 */
export function botPulls(
  work: WorkRow[],
  items: ItemRow[],
  chats: BotChat[],
  focused: string | null,
  resolved: (ref: Ref) => LinkedItem | null
): BotPull[] {
  const titleOf = new Map(chats.map((chat) => [chat.id, chat.title]))
  const focusedTitle = focused ? (titleOf.get(focused) ?? null) : null
  const sources: Source[] = [
    ...work.flatMap((row) =>
      row.pr
        ? [{ ref: row.pr, via: row.name, chat: row.chat, chatId: null, server: row.server, at: row.startedAt }]
        : []
    ),
    ...items.flatMap((item) =>
      item.prs.map((ref) => ({
        ref,
        via: `#${item.number} ${item.title}`,
        chat: item.chatId ? (titleOf.get(item.chatId) ?? null) : null,
        chatId: item.chatId,
        server: null,
        at: item.updatedAt
      }))
    )
  ]
  const byKey = new Map<string, BotPull & { at: number }>()
  for (const source of sources) {
    const item = resolved(source.ref)
    if (!item || item.kind !== 'pr') continue
    const thisChat =
      focused !== null &&
      (source.chatId === focused || (source.chatId === null && sameTitle(source.chat, focusedTitle)))
    const key = keyOf(source.ref)
    const known = byKey.get(key)
    if (known) {
      // a later source only adds what the first lacked: that this chat links it too
      known.thisChat ||= thisChat
      known.at = Math.max(known.at, source.at)
      continue
    }
    byKey.set(key, {
      ...item,
      url: `https://github.com/${item.repo}/pull/${item.number}`,
      via: source.via,
      chat: source.chat,
      thisChat,
      server: source.server,
      at: source.at
    })
  }
  return [...byKey.values()]
    .sort(
      (a, b) =>
        Number(b.thisChat) - Number(a.thisChat) ||
        Number(b.state === 'OPEN') - Number(a.state === 'OPEN') ||
        b.at - a.at
    )
    .map(({ at: _at, ...pull }) => pull)
}

/** The focused chat, when Orca names one and it is the bot's. */
export function focusedChat(workspace: WorkspaceRef, chats: BotChat[]): BotChat | null {
  return workspace.chat ? (chats.find((chat) => chat.id === workspace.chat) ?? null) : null
}

/** The bot's workers on this machine, by the folder they work in; a reused workspace shows its latest. */
export function workerWorkspaces(work: WorkRow[]): Map<string, BotWorker> {
  const found = new Map<string, WorkRow>()
  for (const row of work) {
    if (!row.path || row.server) continue
    const known = found.get(row.path)
    if (!known || row.startedAt > known.startedAt) found.set(row.path, row)
  }
  return new Map(
    [...found].map(([id, row]) => [id, { name: row.name, state: row.state, chat: row.chat, server: null }])
  )
}

/** The folder of the focused chat's latest worker on this machine, which the Changes tab then shows first. */
export function chatWorkspace(work: WorkRow[], chat: BotChat | null): string | null {
  if (!chat) return null
  const own = work.filter((row) => row.path && !row.server && sameTitle(row.chat, chat.title))
  return own.sort((a, b) => b.startedAt - a.startedAt)[0]?.path ?? null
}

/** The chat a fix of this pull request goes to: the one owning an item that links it, else the focused one, else Home. */
export function handoffChat(items: ItemRow[], pr: Ref, focused: BotChat | null): string | null {
  const owner = items.find((item) => item.prs.some((ref) => keyOf(ref) === keyOf(pr)) && item.chatId)
  return owner?.chatId ?? focused?.id ?? null
}

/** The `orca orchestration send` that hands a fix to a bot; the message goes on stdin. */
export function handoffArgs(botId: string, chatId: string | null, subject: string): string[] {
  return [
    'orchestration',
    'send',
    '--to',
    `bot:${botId}`,
    ...(chatId ? ['--chat', chatId] : []),
    '--type',
    'handoff',
    '--subject',
    subject,
    '--body-file',
    '-',
    '--json'
  ]
}

type Cli = (args: string[], input?: string) => Promise<unknown>

const orcaCli: Cli = async (args, input) => {
  const out = JSON.parse(await run('orca', args, { timeoutMs: 20_000, input })) as {
    ok: boolean
    result?: unknown
    error?: { message: string }
  }
  if (!out.ok) throw new Error(out.error?.message ?? `orca ${args.slice(0, 3).join(' ')}`)
  return out.result
}

/** Bots change their work while they run; what one read is shared by the panel's next few questions. */
const BOT_TTL_MS = 30_000

/** Each bot's chats, work and items, read through the CLI and kept briefly. */
export function botDirectory(cli: Cli = orcaCli) {
  const memory = new Map<string, { at: number; value: Promise<unknown> }>()
  const read = <T>(args: string[], parse: (raw: never) => T): Promise<T> => {
    const key = args.join('\u0000')
    const last = memory.get(key)
    if (!last || Date.now() - last.at > BOT_TTL_MS) {
      const value = cli([...args, '--json'])
      memory.set(key, { at: Date.now(), value })
      value.catch(() => memory.delete(key))
    }
    return memory.get(key)!.value.then((raw) => parse(raw as never))
  }
  return {
    chats: (botId: string) => read(['bot', 'chats', '--bot', botId], parseChats),
    work: (botId: string) => read(['bot', 'work', 'list', '--bot', botId], parseWork),
    items: (botId: string) => read(['bot', 'item', 'list', '--bot', botId], parseItems),
    /** Hands a message to a bot; nothing of the bot is read or changed otherwise. */
    handoff: (botId: string, chatId: string | null, subject: string, text: string) =>
      cli(handoffArgs(botId, chatId, subject), text)
  }
}

export type BotDirectory = ReturnType<typeof botDirectory>

/** A bot's home or one of its worker's worktrees, as the worker finds it. */
export type BotPlace = {
  bot: { id: string; name: string }
  role: 'home' | 'worker'
  /** The worker's rows of the work list, on a worker's worktree. */
  rows: WorkRow[]
}

/** Puts together what the panel shows of a bot: its chat, repositories, pull requests and worker. */
export async function botContext(
  place: BotPlace,
  workspace: WorkspaceRef,
  bots: BotDirectory,
  book: ReferenceBook,
  repos: string[]
): Promise<BotContext> {
  const [chats, work, items] = await Promise.all([
    bots.chats(place.bot.id).catch(() => [] as BotChat[]),
    bots.work(place.bot.id).catch(() => [] as WorkRow[]),
    bots.items(place.bot.id).catch(() => [] as ItemRow[])
  ])
  const chat = place.role === 'home' ? focusedChat(workspace, chats) : null
  const refs = [...work.flatMap((row) => (row.pr ? [row.pr] : [])), ...items.flatMap((item) => item.prs)]
  await book.learn(refs).catch(() => undefined)
  const resolved = (ref: Ref) => book.itemAt(keyOf(ref))
  const worker =
    [...place.rows]
      .sort((a, b) => b.startedAt - a.startedAt)
      .map(({ name, state, chat: from, server }) => ({ name, state, chat: from, server }))[0] ?? null
  return {
    bot: place.bot,
    role: place.role,
    chatFocus: workspace.chat !== undefined,
    chat,
    repos,
    pulls: botPulls(work, items, chats, chat?.id ?? null, resolved),
    worker
  }
}
