import { assert, test } from 'orca/testing'
import type { BotChat, LinkedItem } from '../protocol.ts'
import {
  pathOfWorkspaceId,
  sameTitle,
  botContext,
  botDirectory,
  botOfJson,
  botPulls,
  chatWorkspace,
  focusedChat,
  handoffArgs,
  handoffChat,
  parseChats,
  parseItems,
  parseWork,
  prRefOf,
  workerWorkspaces
} from './bots.ts'
import type { Ref, ReferenceBook } from './mentions.ts'

// trimmed from what `orca bot work list --json` printed for the CRM bot
const WORK = {
  items: [
    {
      state: 'completed',
      workspace: 'Contribute to orca fork',
      server: null,
      pr: { url: 'https://github.com/stablyai/orca/pull/56974', state: 'open' },
      startedAt: 300,
      source: { source: 'app', title: 'Plugin chat' }
    },
    {
      state: 'completed',
      workspace: 'Inbox enter key send',
      server: null,
      pr: null,
      startedAt: 200,
      source: { source: 'app', title: 'Home' }
    },
    {
      state: 'working',
      workspace: 'On the NAS',
      server: 'NAS',
      pr: { url: 'https://github.com/acme/api/pull/9' },
      startedAt: 400,
      source: { title: 'Plugin chat' }
    },
    {
      state: 'completed',
      workspace: 'Fix windows',
      server: null,
      pr: { url: 'https://github.com/ablause/orca-github-pull-requests/pull/6' },
      startedAt: 100,
      source: { title: 'Plugin chat' }
    }
  ],
  workspaces: [
    { id: 'p-orca::/orca/houndshark', name: 'Contribute to orca fork' },
    { id: 'p-crm::/crm/graysby', name: 'Inbox enter key send' },
    { id: 'p-pr::/pr/cetus', name: 'Fix windows' }
  ]
}

const ITEMS = {
  items: [
    {
      number: 10,
      title: 'Contribute to Orca',
      chat: { id: 'chat-plugin' },
      links: [
        { kind: 'dispatch', ref: 'ctx_1', pr: null },
        {
          kind: 'pr',
          ref: 'stablyai/orca#56974',
          pr: { url: 'https://github.com/stablyai/orca/pull/56974' }
        }
      ],
      updatedAt: 500
    },
    { number: 22, title: 'Todos', chat: { id: 'chat-home' }, links: [], updatedAt: 50 },
    { number: 23, title: 'Docs', chat: { id: 'chat-docs' }, links: [{ kind: 'pr', ref: 'acme/docs#3' }], updatedAt: 60 }
  ]
}

const CHATS: BotChat[] = [
  { id: 'chat-plugin', title: 'Plugin "chat"', home: false },
  { id: 'chat-home', title: 'Home', home: true },
  { id: 'chat-docs', title: 'Docs chat', home: false }
]

const pr = (repo: string, number: number, state: LinkedItem['state'] = 'OPEN'): LinkedItem => ({
  kind: 'pr',
  repo,
  number,
  title: `${repo}#${number}`,
  state,
  isDraft: false,
  stateReason: null
})
const GITHUB: Record<string, LinkedItem> = {
  'stablyai/orca#56974': pr('stablyai/orca', 56974),
  'acme/api#9': pr('acme/api', 9),
  'ablause/orca-github-pull-requests#6': pr('ablause/orca-github-pull-requests', 6, 'MERGED'),
  'acme/docs#3': pr('acme/docs', 3)
}
const resolved = (ref: Ref) => GITHUB[`${ref.repo}#${ref.number}`] ?? null

test('a workspace the CLI names <project>::<path> is matched by its folder', () => {
  assert.equal(pathOfWorkspaceId('b698::C:/Users/M/Desktop/ORCA/crm/elkhorn'), 'C:/Users/M/Desktop/ORCA/crm/elkhorn')
  assert.equal(pathOfWorkspaceId('238c::C:\Users\M\Reklam::workspace:37fd'), 'C:\Users\M\Reklam')
  assert.equal(pathOfWorkspaceId('identity:wt2:local:9663'), null)
  assert.equal(pathOfWorkspaceId(null), null)
})

test('a pull request is named by its URL or owner/repo#N, nothing else', () => {
  assert.deepEqual(prRefOf('https://github.com/stablyai/orca/pull/56974'), { repo: 'stablyai/orca', number: 56974 })
  assert.deepEqual(prRefOf('stablyai/orca#56974'), { repo: 'stablyai/orca', number: 56974 })
  assert.equal(prRefOf('https://github.com/stablyai/orca/issues/3'), null)
  assert.equal(prRefOf('#12'), null)
  assert.equal(prRefOf(null), null)
})

test('a bot is read from its bot.json; a missing id or name reads as empty, anything else as no bot', () => {
  assert.deepEqual(botOfJson('{"id":"b1","name":"CRM","skillProjects":["p1",2]}'), {
    id: 'b1',
    name: 'CRM',
    projects: ['p1']
  })
  assert.deepEqual(botOfJson('{"skillProjects":["p1"]}'), { id: '', name: '', projects: ['p1'] })
  assert.equal(botOfJson('not json'), null)
  assert.equal(botOfJson('[]'), null)
  assert.equal(botOfJson('null'), null)
})

test('each worker is tied to its workspace by name; one on a paired server has none here', () => {
  const work = parseWork(WORK)
  assert.deepEqual(
    work.map((row) => [row.name, row.path, row.chat, row.pr?.number ?? null]),
    [
      ['Contribute to orca fork', '/orca/houndshark', 'Plugin chat', 56974],
      ['Inbox enter key send', '/crm/graysby', 'Home', null],
      ['On the NAS', null, 'Plugin chat', 9],
      ['Fix windows', '/pr/cetus', 'Plugin chat', 6]
    ]
  )
  assert.equal(work[2]!.server, 'NAS')
  assert.deepEqual(parseWork({}), [])
})

test('an item links its pull requests by URL or ref, and names the chat that owns it', () => {
  const items = parseItems(ITEMS)
  assert.deepEqual(
    items.map((item) => [item.number, item.chatId, item.prs.map((ref) => `${ref.repo}#${ref.number}`)]),
    [
      [10, 'chat-plugin', ['stablyai/orca#56974']],
      [22, 'chat-home', []],
      [23, 'chat-docs', ['acme/docs#3']]
    ]
  )
  assert.deepEqual(parseItems({ items: [{ title: 'no number' }] }), [])
})

test('a closed chat is left out', () => {
  assert.deepEqual(
    parseChats({
      chats: [{ id: 'a', title: 'A', home: true }, { id: 'b', title: 'B', closed: true }, { title: 'no id' }]
    }),
    [{ id: 'a', title: 'A', home: true }]
  )
})

test("the bot's pull requests come once each, open first, then the newest; work and items both count", () => {
  const pulls = botPulls(parseWork(WORK), parseItems(ITEMS), CHATS, null, resolved)
  assert.deepEqual(
    pulls.map((pull) => [`${pull.repo}#${pull.number}`, pull.thisChat]),
    [
      ['stablyai/orca#56974', false],
      ['acme/api#9', false],
      ['acme/docs#3', false],
      ['ablause/orca-github-pull-requests#6', false]
    ]
  )
  const orca = pulls.find((pull) => pull.number === 56974)!
  assert.equal(orca.via, 'Contribute to orca fork')
  assert.equal(orca.chat, 'Plugin chat')
  assert.equal(orca.url, 'https://github.com/stablyai/orca/pull/56974')
  assert.equal(pulls.find((pull) => pull.number === 9)!.server, 'NAS')
  // what GitHub does not know, or what is an issue, is left out
  assert.deepEqual(
    botPulls(parseWork(WORK), [], CHATS, null, () => null),
    []
  )
})

test("with a chat focused, that chat's pull requests lead: by the item's chat id or the worker's chat title", () => {
  const docs = botPulls(parseWork(WORK), parseItems(ITEMS), CHATS, 'chat-docs', resolved)
  assert.deepEqual(
    docs.filter((pull) => pull.thisChat).map((pull) => pull.number),
    [3]
  )
  assert.equal(docs[0]!.number, 3)
  const plugin = botPulls(parseWork(WORK), parseItems(ITEMS), CHATS, 'chat-plugin', resolved)
  assert.deepEqual(
    plugin.filter((pull) => pull.thisChat).map((pull) => pull.number),
    [56974, 9, 6]
  )
})

test("a bot's worker worktrees on this machine, the latest worker per workspace, and the focused chat's own", () => {
  const work = parseWork(WORK)
  const workers = workerWorkspaces([...work, { ...work[0]!, state: 'working', chat: 'Docs chat', startedAt: 900 }])
  assert.deepEqual([...workers.keys()], ['/orca/houndshark', '/crm/graysby', '/pr/cetus'])
  assert.equal(workers.get('/orca/houndshark')!.state, 'working')
  assert.equal(chatWorkspace(work, CHATS[0]!), '/orca/houndshark')
  assert.equal(chatWorkspace(work, CHATS[1]!), '/crm/graysby')
  assert.equal(chatWorkspace(work, CHATS[2]!), null)
  assert.equal(chatWorkspace(work, null), null)
})

test('the focused chat is only one Orca names and the bot has', () => {
  const ref = { id: 'folder:bot', branch: '', displayName: 'CRM', terminalIds: [] }
  assert.equal(focusedChat(ref, CHATS), null)
  assert.equal(focusedChat({ ...ref, chat: null }, CHATS), null)
  assert.equal(focusedChat({ ...ref, chat: 'chat-docs' }, CHATS)?.title, 'Docs chat')
  assert.equal(focusedChat({ ...ref, chat: 'another-bots-chat' }, CHATS), null)
})

test("a fix goes to the chat owning the pull request's item, else the focused chat, else Home", () => {
  const items = parseItems(ITEMS)
  assert.equal(handoffChat(items, { repo: 'StablyAI/Orca', number: 56974 }, null), 'chat-plugin')
  assert.equal(handoffChat(items, { repo: 'acme/api', number: 9 }, CHATS[2]!), 'chat-docs')
  assert.equal(handoffChat(items, { repo: 'acme/api', number: 9 }, null), null)
  assert.deepEqual(handoffArgs('bot-1', 'chat-plugin', 'Fix a/b#1'), [
    'orchestration',
    'send',
    '--to',
    'bot:bot-1',
    '--chat',
    'chat-plugin',
    '--type',
    'handoff',
    '--subject',
    'Fix a/b#1',
    '--body-file',
    '-',
    '--json'
  ])
  assert.equal(handoffArgs('bot-1', null, 'x').includes('--chat'), false)
})

test("the directory reads each bot's lists through the CLI once for a while, and hands the message on stdin", async () => {
  const calls: { args: string[]; input?: string }[] = []
  const bots = botDirectory(async (args, input) => {
    calls.push({ args, input })
    if (args[1] === 'work') return WORK
    if (args[1] === 'item') return ITEMS
    if (args[1] === 'chats') return { chats: [{ id: 'chat-home', title: 'Home', home: true }] }
    return { sent: true }
  })
  assert.equal((await bots.work('bot-1')).length, 4)
  await bots.work('bot-1')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0]!.args, ['bot', 'work', 'list', '--bot', 'bot-1', '--json'])
  assert.equal((await bots.items('bot-1')).length, 3)
  assert.equal((await bots.chats('bot-1'))[0]!.home, true)
  await bots.handoff('bot-1', null, 'Fix a/b#1', 'the message')
  assert.equal(calls.at(-1)!.input, 'the message')
})

test("a bot's context: its chat, repositories, pull requests, and on a worker's worktree that worker", async () => {
  const bots = botDirectory(async (args) => {
    if (args[1] === 'work') return WORK
    if (args[1] === 'item') return ITEMS
    return { chats: CHATS }
  })
  const book = {
    learn: async () => undefined,
    itemAt: (key: string) => Object.entries(GITHUB).find(([each]) => each.toLowerCase() === key)?.[1] ?? null
  } as unknown as ReferenceBook
  const home = { id: 'folder:bot', branch: '', displayName: 'CRM', terminalIds: [] }
  const bot = { id: 'bot-1', name: 'CRM' }

  const older = await botContext({ bot, role: 'home', rows: [] }, home, bots, book, ['acme/crm'])
  assert.equal(older.chatFocus, false)
  assert.equal(older.chat, null)
  assert.deepEqual(older.repos, ['acme/crm'])
  assert.equal(older.pulls.length, 4)

  const newer = await botContext({ bot, role: 'home', rows: [] }, { ...home, chat: 'chat-docs' }, bots, book, [])
  assert.equal(newer.chatFocus, true)
  assert.equal(newer.chat?.title, 'Docs chat')
  assert.equal(newer.pulls[0]!.number, 3)

  const tree = { id: 'p-orca::/orca/houndshark', branch: 'feat/x', displayName: 'Contribute', terminalIds: ['t1'] }
  const worker = await botContext({ bot, role: 'worker', rows: parseWork(WORK).slice(0, 1) }, tree, bots, book, [])
  assert.deepEqual(worker.worker, {
    name: 'Contribute to orca fork',
    state: 'completed',
    chat: 'Plugin chat',
    server: null
  })
  assert.equal(worker.chat, null)
})

test("a chat's title matches the work list's spelling, which drops quotes", () => {
  assert.equal(
    sameTitle('Orca GitHub eklentisi "Could not reach GitHub"', 'Orca GitHub eklentisi Could not reach GitHub'),
    true
  )
  assert.equal(sameTitle('İzin formu', 'izin Formu'), true)
  assert.equal(sameTitle('Home', 'Docs'), false)
  assert.equal(sameTitle('', ''), false)
  assert.equal(sameTitle(null, 'Home'), false)
})
