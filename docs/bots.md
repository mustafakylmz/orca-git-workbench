# Git for Agents and Orca bots

This is what the panel does in each bot situation, what was wrong with it up to 1.2.0, what 1.3
changes, and what the plugin API cannot do yet. The audit was run on Orca 1.4.285 (plugin host
API 1.10), against the owner's real bots, without changing any bot's items, chats or workers.

## How a bot looks to a plugin

- A bot's **home** is a folder workspace (for example `~/.orca/bots/crm`) holding its `bot.json`:
  `id`, `name` and `skillProjects`, the Orca project ids it links. It has no branch and no
  terminal.
- **Every chat of a bot runs in that one home.** `workspace.readContext` and `workspace.changed`
  name the workspace, its branch and its terminals; nothing says which chat is focused. A bot's
  Home chat and its other chats are the same place to a plugin on this Orca.
- The bot's **workers** run in worktrees of any project, linked to the bot or not (the CRM bot
  links only `crm`, yet its workers work in `orca-git-workbench`, `orca-github-pull-requests` and
  `orca`). `workspace.list` does not say which worktree belongs to which bot; `orca bot work list`
  does, with each worker's state, its pull request and the chat it came from.
- A bot's **items** (`orca bot item list`) link pull requests too (item 10 of the CRM bot links
  `stablyai/orca#56974`), and name the chat that owns them by id.
- `orca bot chats` lists a bot's chats by id and title. The work list names a worker's chat by
  title only, spelled without the quotes the chat title has
  (`Orca GitHub eklentisi Could not reach GitHub` for `Orca GitHub eklentisi "Could not reach
GitHub"`), so the plugin compares titles by their letters and digits.
- The CLI names a workspace `<project id>::<path>`; the plugin host's `workspace.list` names the
  same one `identity:wt2:local:<instance>`. A worker's worktree is therefore matched by its folder.
  1.3.0 matched by id and found none; 1.3.1 fixes it.
- No host method reads any of this. The plugin's worker already runs the `orca` CLI (for
  `agent list`, `agent read`, `worktree rm`), so it reads the three lists the same way, read-only,
  for 30 seconds at a time. No new capability is needed.

## Audit

| Situation | Before (1.2.0) | After (1.3.1) |
| --- | --- | --- |
| A bot's Home chat (CRM) | The list of `crm`'s pull requests, the Changes picker with `crm`'s worktrees. Nothing said a bot was focused. | A line names the bot. Above the list, **CRM's pull requests**: every pull request its work and items link, on any repository. The picker adds the worktrees its workers work in, on any project, each named as a bot worker with its state and chat. |
| A bot's other chats | Exactly the Home chat's view: the panel cannot tell chats apart. | The same per-bot view, and the line says it covers all of its chats. With an Orca that names the focused chat (see below), each chat gets its own. |
| A bot with one project (CRM) | That project's list and worktrees. | The same, plus the bot's pull requests and its workers' worktrees. |
| A bot with several projects | Only the first project's list, saying "the first of this bot's N projects", with no way to reach the others. | Chips above the list switch between every project's repository and every repository its pull requests are on. (No bot here links more than one project: covered by tests.) |
| A bot with no project (Reklam Denetim and five others) | "This workspace has no Git branch" and your own GitHub dashboard; the Changes tab had nothing to show. | It says the bot links no project; the dashboard stays, with the bot's pull requests above it when its work has any, and the picker lists its workers' worktrees. |
| A worktree a bot's worker works in (`orca/houndshark`, CRM's "Contribute to orca fork") | Its branch, changes and pull request, as any worktree; nothing tied it to the bot. | The same, with a line naming the bot's worker, the chat it came from and its state. Fix with agent offers that worker and the bot. |
| Pull requests a bot's work or items link (`stablyai/orca#56974`, `ablause/orca-github-pull-requests#6` and `#7`) | Shown only if a chat happened to name them, in **Mentioned**, not marked as the bot's. | Listed in the bot's section, the focused chat's first (when known), open before settled, each with the worker or item that links it and its chat. In a repository list, a row the bot links carries the bot's tag. |
| Mentions (what a bot's chats name) | Read from all of the bot's chats at once. | The same on this Orca; only the focused chat's when Orca names it. |
| Fix with agent in a bot's home | Unreachable: the button showed only on the workspace's own pull request, which a bot's home has none of, and its agent list was the focused workspace's terminals, which a bot's home has none of. | Also on a pull request opened from the list in a bot's context. It offers the agents in the worktree of the bot's worker that opened that pull request (found through the work list, on any project, a fork's included), then the bot itself: **Hand to the bot** sends the message with `orca orchestration send --to bot:<id> --chat <chat> --type handoff`, to the chat owning the item that links the pull request, else the focused chat, else the Home chat. The bot then decides which worker fixes it. |
| Fix with agent in a fork's worktree | **Open agent** and Fix with agent found no worktree for `stablyai/orca#56974`: the `orca` project's `origin` is the owner's fork. | A worktree is also found through the project's `upstream` remote. |
| A bot's worktree on a paired server | The NAS server was unreachable during the audit. A worker there shows in the work list with its server. | Its pull request is listed with "on NAS"; its worktree is not offered in Changes, since Git runs on this machine. |
| A bot whose home is on another host or paired server | Not reachable (`workspace.list` rows on another host are skipped). | Unchanged: see below. |
| Orca's built-in bot pages | Not verified: reaching them needs a click in the owner's window, which this audit did not make. The panel follows `workspace.changed`; a page that focuses no workspace leaves the panel on the last one. | Unchanged. |
| A worker's worktree removed from Git but still listed by Orca (`crm/albacore`, `elkhorn`, `graysby`) | Listed in the picker as "not its own checkout". | Unchanged: right as it is, nothing there is acted on. |

## Per-chat focus: on when Orca offers it

Orca's pull request [stablyai/orca#56974](https://github.com/stablyai/orca/pull/56974), not merged
yet, adds `activeAgent` to `workspace.readContext` and `workspace.changed`:
`{ surface: 'chat' | 'terminal', orcaSessionId, providerSessionId, terminalId, agent } | null`,
undefined when Orca does not know. A bot chat's `orcaSessionId` is its chat id.

The panel feature-detects it: only when the context carries `activeAgent` does it pass the focused
chat to the worker. Then:

- the line under the panel's top names the chat;
- the bot's pull requests the chat started or owns come first, tagged **This chat**;
- the list shows the repository of that chat's first pull request;
- the Changes tab picks that chat's latest worker's worktree, unless a worktree is focused;
- mentions come from that chat only;
- switching chats is switching places, as switching workspaces is.

Without `activeAgent` (Orca 1.4.285 and older) nothing is added, and the panel keeps today's
per-bot view: the focused chat is never guessed.

## What remains impossible with today's API

- **Which chat is focused.** Host API 1.10 names the workspace only. Until `activeAgent` ships,
  every chat of a bot is the same place to a plugin.
- **Handing a fix straight to a bot's finished worker.** A worker that has ended takes new work
  from its coordinator (`orchestration send --to dispatch:<id>` from the bot's run), not from a
  plugin, and no host method starts a worker. The panel pastes into the worker's terminal when it
  is still open there, and otherwise hands the fix to the bot, which can start the follow-up.
  The handoff was not sent during this audit, since that would have changed a bot's chat; its
  command is covered by tests.
- **A bot's home or worktrees on another host.** The panel runs `git` on this machine; the plugin
  API has no Git or file access on SSH hosts or paired servers.
- **Orca's own bot pages.** A plugin is told which workspace is focused, not which page of Orca is
  shown, so the panel cannot follow a bot page that focuses no workspace.
- **A bot's projects, chats, work and items through the host API.** They come from `bot.json` and
  the `orca bot` CLI, which the trusted worker runs. A sandboxed plugin could not show them.
