# Git Workbench

Your workspace's Git in one [Orca](https://orca.dev) panel: the files you changed, with their diffs, staged, committed and pushed in place, and beside them the pull request, what blocks its merge, its checks and its review. It follows the focused workspace, so switching worktrees switches what it shows, and a bot's chat shows the bot's project.

![Git Workbench: changes, pull requests, review, Fix with agent and issues in one Orca panel](assets/cover.png)

It reads GitHub through the GitHub CLI you already signed in to, and your checkout through `git`: there is no token to create.

| Changes                                           | Pull request                                          | List                                    |
| ------------------------------------------------- | ----------------------------------------------------- | --------------------------------------- |
| ![The Changes tab](assets/screenshot-changes.png) | ![A pull request](assets/screenshot-pull-request.png) | ![The list](assets/screenshot-list.png) |

## What you get

### Changes

- **Live file changes.** The focused workspace's uncommitted files, grouped the way Orca's Source Control groups them: merge conflicts, staged, changes and untracked, read again every few seconds while the tab shows.
- **Diffs.** A file opens its diff in place, or in Orca's editor.
- **Stage, unstage, discard.** One file or a whole group at once. Discard asks first.
- **Commit, push, pull.** Write a message and commit what is staged. Push (a new branch is published with its upstream, never forced), pull (fast-forward only) or fetch, with the branch and how far it is ahead of or behind its upstream on top.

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

A bot's chat has no worktree of its own, so the panel shows the bot's project instead: its checkout's changes and its repository's pull requests and issues, and says so.

### English and Turkish

The panel speaks Orca's language: when Orca runs in Turkish, every button, tab, notice and error the plugin writes is in Turkish, otherwise in English. It reads the language again as it refreshes, so no reinstall is needed. What comes from GitHub and Git themselves (titles, comments, a refusal's reason) stays as they wrote it, and so does the message Fix with agent drafts for the agent.

## Türkçe

Git Workbench, Orca Türkçe çalışırken panelin tamamını Türkçe gösterir: sekmeler, butonlar, boş durumlar, bildirimler ve eklentinin kendi yazdığı hata mesajları. Geliştiricilerin Türkçede de kullandığı Git terimleri (commit, push, pull, branch, stage, merge, pull request, issue) olduğu gibi kalır. Orca'nın dili değişince yeniden kurmak gerekmez; panel bir sonraki yenilemede yeni dile geçer. GitHub'dan ve Git'ten gelen içerik (başlıklar, yorumlar, Git'in ret gerekçesi) yazıldığı gibi kalır; **Ajanla düzelt** (Fix with agent) butonunun ajana hazırladığı mesaj da İngilizce kalır.

## Install

```sh
orca plugin install mustafakylmz/orca-git-workbench
```

Or in Orca, open Settings, then Plugins, and search for **Git Workbench**. Orca shows what the plugin may do and asks you to approve it. The panel appears as **Git** in the right sidebar.

### Requirements

- Orca 1.4.260 or newer.
- [Git](https://git-scm.com) on the `PATH`.
- The [GitHub CLI](https://cli.github.com), signed in with `gh auth login` on the machine that runs Orca.

## What it is allowed to do

The plugin runs its own code on your machine, as you, which Orca marks as **Full access**. Here is what that code does with it.

- **GitHub.** Every call goes through `gh` with your account, so the plugin sees what you can see on GitHub and acts with your permissions. It merges, comments, resolves threads or closes only when you press the button, and asks first for a merge.
- **Your checkout.** The Changes tab runs `git` in the folder of the focused workspace (or a bot's project), and only on files `git status` lists there. It writes only when you press a button, never force-pushes and pulls only by fast-forward.
- **Orca** (`workspace:read`, `agent:read`). It reads your workspaces, their terminals and agents to follow the focused one. `workspace:write` lets Open agent and Check out in Orca switch to that tab.
- **Terminals** (`terminal:read`, `terminal:send`). To find the pull requests your agents name, it reads what the focused workspace's terminals show when an agent ends a turn and what a bot's chat says, and sends GitHub only the `owner/repo#number` references it found. It types into a terminal only when you press Send in Fix with agent, into the agent you picked.
- **Tool hooks.** It hears Claude Code's `AskUserQuestion` calls through Orca's tool hooks, and never changes or blocks them.
- **Storage** (`storage:own`). It keeps the questions agents asked in its own storage, so one asked while you were away is still marked when you come back.

It sends nothing anywhere but GitHub, through `gh`, and keeps no analytics.

## Windows

Works on Windows, macOS and Linux. On Windows the plugin runs Orca's command-line tool, not the app, so Check out in Orca and the other Orca actions work there too. The panel has no network of its own: the worker downloads each image and hands it over inline, shrinking those over 700 KB with `sips`, which only macOS has; on Windows and Linux a large image shows as a link to GitHub, and so do videos.

## Limits

- Merging goes through `gh` against the repository and never touches your checkout. A merge is refused when commits landed after the panel last loaded.
- The panel asks GitHub for the pull request's state every 15 seconds while checks run and every 60 seconds otherwise, only while it is visible, and every 15 minutes once the pull request is merged or closed. When GitHub's rate limit is reached, it stops calling it until the limit resets.
- The timeline shows the last 150 events and the Files tab the first 300 files.
- Check out in Orca works for pull requests from branches of the same repository. A fork's pull request is refused, with the `gh pr checkout` command to use instead.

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
