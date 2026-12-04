# Git Workbench

Your workspace's Git in one [Orca](https://orca.dev) panel: the files you changed, with their diffs, staged, committed and pushed in place, the commits not pushed or pulled yet, and beside them the pull request, what blocks its merge, its checks and its review. It follows the focused workspace, so switching worktrees switches what it shows, and a picker in its header shows any other worktree of the same project, a bot's included.

![Git Workbench: changes, pull requests, review, Fix with agent and issues in one Orca panel](assets/cover.png)

It reads GitHub through the GitHub CLI you already signed in to, and your checkout through `git`: there is no token to create.

| Changes                                           | Pull request                                          | List                                    |
| ------------------------------------------------- | ----------------------------------------------------- | --------------------------------------- |
| ![The Changes tab](assets/screenshot-changes.png) | ![A pull request](assets/screenshot-pull-request.png) | ![The list](assets/screenshot-list.png) |

## What you get

### Changes

- **Every worktree of the project.** The header names the project and branch shown (`crm · main`) and opens the list of the project's worktrees, its own checkout included: those with uncommitted changes are marked with their count, the most recently changed come first. The focused worktree is picked on its own; a bot's home picks the one changed last, and opens the list. Everything the tab does acts on the worktree picked.
- **Live file changes.** The picked worktree's uncommitted files, grouped the way Orca's Source Control groups them: merge conflicts, staged, changes and untracked, read again every few seconds while the tab shows.
- **Diffs.** A file opens its diff in place, or in Orca's editor.
- **Stage, unstage, discard.** One file or a whole group at once. Discard asks first.
- **Commit, push, pull.** Write a message and commit what is staged, or Commit & Push in one click. Amend the last commit while it is only on your machine. Push (a new branch is published with its upstream, never forced), pull (fast-forward only), Sync (pull, then push) or fetch, with the branch and how far it is ahead of or behind its upstream on top. The message you are writing is kept for each worktree until you commit it.
- **AI commit message.** The sparkle button in the commit box writes a message from the staged diff, with Orca's own prompt, using Claude Code or Codex (Orca's default agent when it is one of them). You read and edit it before committing.
- **Committed work stays in sight.** Below the files, **Outgoing** lists the branch's commits not pushed yet, **Incoming** those on its upstream not pulled yet (as the last fetch saw them), and **Recent commits** the ones before them, as Orca's Source Control graph marks them. A commit opens to its files, a file to its diff.
- **Branches and stashes.** The branch name opens the local branches to switch to, and a name to create one. Stash every change, untracked files included, then apply (pop) or drop a stash; dropping asks first.

### Pull requests

- **What blocks the merge.** One line, worst first: conflicts, failing checks, changes requested, out of date, checks running, review required, open conversations, or ready. The Merge button sits beside it, with the merge method, auto-merge, the admin bypass, draft and close one fold away.
- **Checks.** Failing checks first, each opening its log.
- **Conversation.** The pull request's images as thumbnails that open full size, then the description, reviews with their threads (Reply, Resolve, Open file), pushes and events, and a form to comment, approve or request changes.
- **Files and commits.** Changed files with their diffs, each opening in Orca's editor, and the commits.
- **Fix with agent.** For a failing check, a merge conflict or the unresolved review threads, the panel drafts one message with the failing log lines or every unresolved thread, without resolving any of them, lets you edit it and pick an agent of the workspace, then pastes it into that agent's terminal.
- **What your agents talk about.** A pull request or an issue an agent named, in its terminal or in a bot's chat, carries a **Mentioned** tag in the list. One it asks you about (Claude Code's `AskUserQuestion`) carries a **Question** tag that quotes it until you answer.
- **Anywhere in Orca.** Any pull request in the list opens in the panel, with **Check out in Orca** to start a worktree on its branch, or **Open agent** when an agent already works on it. With no repository focused, the panel lists your review requests, your pull requests and your issues.

### Issues

An issue opens in the same panel with its labels, assignees, linked pull requests, images and conversation, and a form to comment, close or reopen it.

### Bots

A bot's chat has no worktree of its own, so the panel shows the bot's projects instead: the Changes tab lists their worktrees, the most recently changed first, so the work of every agent on them is one click away, and the list shows the repository's pull requests and issues.

### English and Turkish

The panel speaks Orca's language: when Orca runs in Turkish, every button, tab, notice and error the plugin writes is in Turkish, otherwise in English. It reads the language again as it refreshes, so no reinstall is needed. What comes from GitHub and Git themselves (titles, comments, a refusal's reason) stays as they wrote it, and so does the message Fix with agent drafts for the agent.

## Türkçe

Değişiklikler sekmesinin başlığı gösterilen proje ve branch'i yazar (`crm · main`) ve projenin tüm worktree'lerini açar: commit edilmemiş değişikliği olanlar sayısıyla işaretlenir, en son değişen en üsttedir. Bir botun sohbetinde liste kendiliğinden açılır. Altta **Giden** (henüz push edilmemiş), **Gelen** (henüz pull edilmemiş) ve **Son commit'ler** listelenir; her commit dosyalarına, her dosya diff'ine açılır. Commit kutusundaki ışıltı butonu stage'deki değişikliklerden Claude Code ya da Codex ile commit mesajı yazar; Commit & Push, amend, Sync, stash ve branch değiştirme de buradadır.

Git Workbench, Orca Türkçe çalışırken panelin tamamını Türkçe gösterir: sekmeler, butonlar, boş durumlar, bildirimler ve eklentinin kendi yazdığı hata mesajları. Geliştiricilerin Türkçede de kullandığı Git terimleri (commit, push, pull, branch, stage, merge, pull request, issue) olduğu gibi kalır. Orca'nın dili değişince yeniden kurmak gerekmez; panel bir sonraki yenilemede yeni dile geçer. GitHub'dan ve Git'ten gelen içerik (başlıklar, yorumlar, Git'in ret gerekçesi) yazıldığı gibi kalır; **Ajanla düzelt** (Fix with agent) butonunun ajana hazırladığı mesaj da İngilizce kalır.

## Install

```sh
orca plugin install mustafakylmz/orca-git-workbench
```

Or in Orca, open Settings, then Plugins, and search for **Git Workbench**. Orca shows what the plugin may do and asks you to approve it. The panel appears as **Git** in the right sidebar.

### Requirements

- Orca 1.4.260 or newer.
- For AI commit messages, [Claude Code](https://claude.com/claude-code) or [Codex](https://developers.openai.com/codex/cli).
- [Git](https://git-scm.com) on the `PATH`.
- The [GitHub CLI](https://cli.github.com), signed in with `gh auth login` on the machine that runs Orca.

## What it is allowed to do

The plugin runs its own code on your machine, as you, which Orca marks as **Full access**. Here is what that code does with it.

- **GitHub.** Every call goes through `gh` with your account, so the plugin sees what you can see on GitHub and acts with your permissions. It merges, comments, resolves threads or closes only when you press the button, and asks first for a merge.
- **Your checkout.** The Changes tab runs `git` in the worktree picked in its header, which must be one of the focused project's worktrees (or a bot's projects'), and only on files `git status` lists there and commits its log lists. It writes only when you press a button, never force-pushes, refuses to amend a commit already on a remote, and pulls only by fast-forward.
- **AI commit messages.** Only when you press the sparkle button, the plugin runs your own Claude Code (`claude -p`, no tools, hooks or MCP servers) or Codex (`codex exec`, read-only, ephemeral) in that worktree and hands it the staged file list and diff, as Orca's own Generate button does. The agent sends them to its provider under your account. Orca offers plugins no text generation of its own, so this is the agent's CLI, not Orca's setting.
- **Orca** (`workspace:read`, `agent:read`). It reads your workspaces, their terminals and agents to follow the focused one. `workspace:write` lets Open agent and Check out in Orca switch to that tab.
- **Terminals** (`terminal:read`, `terminal:send`). To find the pull requests your agents name, it reads what the focused workspace's terminals show when an agent ends a turn and what a bot's chat says, and sends GitHub only the `owner/repo#number` references it found. It types into a terminal only when you press Send in Fix with agent, into the agent you picked.
- **Tool hooks.** It hears Claude Code's `AskUserQuestion` calls through Orca's tool hooks, and never changes or blocks them.
- **Storage** (`storage:own`). It keeps the questions agents asked, the commit message you are writing for each worktree and whether the Changes tab was open in its own storage, so they are still there when you come back.

It sends nothing anywhere but GitHub, through `gh`, and the staged diff to your own agent when you ask it for a commit message. It keeps no analytics.

## Windows

Works on Windows, macOS and Linux. On Windows the plugin runs Orca's command-line tool, not the app, so Check out in Orca and the other Orca actions work there too. The panel has no network of its own: the worker downloads each image and hands it over inline, shrinking those over 700 KB with `sips`, which only macOS has; on Windows and Linux a large image shows as a link to GitHub, and so do videos.

## Limits

- Merging goes through `gh` against the repository and never touches your checkout. A merge is refused when commits landed after the panel last loaded.
- The panel asks GitHub for the pull request's state every 15 seconds while checks run and every 60 seconds otherwise, only while it is visible, and every 15 minutes once the pull request is merged or closed. When GitHub's rate limit is reached, it stops calling it until the limit resets.
- The timeline shows the last 150 events and the Files tab the first 300 files.
- Check out in Orca works for pull requests from branches of the same repository. A fork's pull request is refused, with the `gh pr checkout` command to use instead.
- The commit lists show the newest 50 outgoing and incoming commits and 10 recent ones. Incoming commits are those the last fetch brought: press Fetch to see newer ones.
- AI commit messages need Claude Code or Codex installed. Orca's other agents, and the model or prompt chosen in Orca's Source Control AI settings, are not used: plugins cannot read those settings.
- Stashes belong to the repository, so every worktree of it lists the same ones, each marked with the branch it was made on.

## Develop

```sh
npm ci
scripts/orca-types.sh .
npm run check
npm test
orca plugin dev watch .
```

`npm ci` writes no symlinks (see `.npmrc`): Orca refuses a plugin folder that holds one, and `orca plugin dev watch .` loads this folder as it is.

## Credits

Git Workbench started as a fork of [Pull Requests for GitHub](https://github.com/ablause/orca-github-pull-requests) by [ablause](https://github.com/ablause), which built the pull request, review, issue and Fix with agent panel. This plugin adds the Changes tab (stage, commit, push and pull), a bot's project in its chat, and Windows support.

## License

[MIT](LICENSE), copyright ablause and mustafakylmz. The bundled Preact, htm and Lucide icons keep their own licenses, in `src/vendor`.
