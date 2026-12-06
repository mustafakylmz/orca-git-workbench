# Git Workbench

Your workspace's Git in one [Orca](https://orca.dev) panel: the files you changed, with their diffs, staged, committed and pushed in place, the commits not pushed or pulled yet, and beside them the pull request, what blocks its merge, its checks and its review. It follows the focused workspace, so switching worktrees switches what it shows, and two compact buttons at the top of every tab pick the repository (any other worktree of the same project, a bot's included) and its branch.

![Git Workbench: changes, pull requests, review, Fix with agent and issues in one Orca panel](assets/cover.png)

It reads GitHub through the GitHub CLI you already signed in to, and your checkout through `git`: there is no token to create.

Version 1.6.0, for Orca 1.4.260 or newer, in every language Orca's own interface comes in: English, Simplified and Traditional Chinese, Korean, Japanese, Spanish, French, Portuguese, Russian, Turkish and German.

| Repository and branch                                               | Changes                                           | Branches and merging                                       | Pull request                                          | List                                    |
| ------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------- |
| ![The repository and branch pickers](assets/screenshot-pickers.png) | ![The Changes tab](assets/screenshot-changes.png) | ![Other branches and a merge](assets/screenshot-merge.png) | ![A pull request](assets/screenshot-pull-request.png) | ![The list](assets/screenshot-list.png) |

## What you get

### Changes

Changes is the panel's first tab and the one it opens on. It is laid out as Orca's own Source Control panel is: what you do every day on top, everything else one menu or one fold away.

- **Repository and branch on top of every tab.** Two compact buttons side by side, on Changes, Pull requests and Issues alike: the repository shown (`crm`) and its branch (`main`, with `2↑ 1↓` when it is ahead or behind its upstream). A long name is cut short and shown whole in the tooltip. Each opens its own list over the page, never pushing it down: a filter field when the list is long, the arrow keys and Enter to pick, Escape or a click outside to close; opening one closes the other. Closed, neither takes any room.
- **Every worktree of the project.** The repository button lists the project's worktrees, its own checkout included: those with uncommitted changes are marked with their count, the most recently changed come first. The focused worktree is picked on its own; a bot's home picks the one changed last. Everything the Changes tab does acts on the worktree picked.
- **Live file changes.** The picked worktree's uncommitted files, grouped the way Orca's Source Control groups them: merge conflicts, staged, changes and untracked, each group folding shut, read again every few seconds while the tab shows.
- **Each file at a glance.** A row shows the file's type icon, its name and folder, the lines it adds and removes (`+12 −3`, from `git diff --numstat`) and Git's letter.
- **A click opens the diff in the editor.** Clicking a file opens its diff in Orca's own diff tab in the main area (`orca file diff`), the staged diff for a staged file and the file itself for a conflict, however large it is: the diff never passes through the panel. A commit's or another branch's file, which Orca cannot open as a diff, opens below its row a page at a time, with **Show more** for the next lines, so a large one never fails.
- **Every number has its files behind it.** Each group's header counts its files and adds up their lines, and every file is listed by name under it with its status and `+/−` lines. A line total never stands without the files that make it: a folded group shows the count beside its name, a folded folder, commit or branch says how many files it holds (**14 files**), the Branches header counts its branches, and the lines appear once the files are on screen. When one file makes up more than half of over 500 changed lines, a muted line under the header says so, **Mostly package-lock.json (+4,500)**, and opens its diff.
- **Two agents on one file, seen early.** A changed file that also has uncommitted edits in another worktree of the same repository carries a small tag, **also in siren** (or **in 2 other worktrees**); its tooltip names them and says the edits may conflict when merged. Clicking the tag shows that worktree, or a short list when there are several; the rest of the row still opens the diff. No overlap, no tag.
- **A file listed twice says why.** A file you staged and then edited again is in both Staged changes and Changes. The staged row says **also edited since staging** and the other one **also staged**; the tooltip explains that the newer edits are not in the next commit until you stage the file again.
- **New folders and nested checkouts, one row each.** A folder Git tracks nothing in is one row (`gen/`, new folder · 120 files) that opens to its files; a small one opens on its own. Another Git checkout inside the folder, such as the worktrees Orca keeps inside a project's own checkout (`siren/`, `barb/`), is one row too, marked **not your edits** with its kind and file count (`siren/` · nested worktree · 412 files), and counted apart in the header. Stage all leaves these out; staging one by hand asks first, since Git records it as an embedded repository (a gitlink), not its files, and the panel never deletes one. One staged by mistake shows as **embedded repo** and unstages in one click.
- **Find a file in a long list.** Past 20 changed files a small field finds them by any part of their name or folder. Every group narrows to what matches, folded ones open, and the headers read **7 of 214 files**. While it is on, staging and unstaging act on exactly the files on screen and say so (**Stage the 7 files shown**), and nothing can be discarded or deleted but from a file's own row. Escape or the cross brings everything back as it was.
- **Newest first, when you want it.** **Newest first** in the commit menu (and a clock beside the filter of a long list) sorts each group by when a file was last written on disk and shows how long ago (**2 min ago**); the tooltip has the exact time. A deleted file has none and comes last. Rows hold still while the pointer is over them, so none moves under a click while agents write. The choice is remembered.
- **Stage all says what it stages.** When the set is large or surprising (more than 50 files, more than 5,000 lines, or nested checkouts left out), Stage all first sums it up in place: how many files and lines, the new folders that hold them, and the nested checkouts it leaves out. The groups open so every file is listed, and nothing is staged until you press **Stage N files**.
- **Stage, unstage, discard.** On the row, shown on hover or focus, for one file, or on a group's header for all of it. Discard asks first.
- **One button for what comes next.** Below the message, one button does what the worktree needs next, as Orca's does: commit what is staged, stage everything when nothing is, then push, publish, pull or sync. Its menu holds the rest: Commit, Commit & Push, amend the last commit (while it is only on your machine), Undo last commit, Push (a new branch is published with its upstream, never forced), Pull (fast-forward only), Sync, Fetch, Stash and the Newest first order. Ctrl+Enter commits, Ctrl+Shift+Enter commits and pushes, Escape closes a menu and the arrow keys walk it. The message you are writing is kept for each worktree until you commit it.
- **Sync, when both sides have new commits.** A plain pull cannot bring in the remote's commits once you have commits of your own, so Sync fetches and shows what is new first: **origin/main has 2 new commits (5 files). Combine them with your 3 commits?**, every file by name, each opening its diff. **Combine** makes one merge commit on your computer only; the main button then becomes Push, which stays a click of its own, and **Undo merge** takes the merge back until you push. When both sides changed the same place, the files are named, nothing is changed, and the panel says what to ask your agent. It does not combine while tracked files have uncommitted changes, when either side moved since the preview (the remote is asked again), or when a file Git does not track, even an ignored one such as `.env`, would be overwritten. Nothing is rebased, reset, stashed or forced. With new commits on one side only, Sync just pulls or pushes.
- **A merge that cannot leave a mess.** Before Pull, Sync or a merge of branches touches a file, the panel tries what could stop Git halfway: the hooks and the lock on the branch, filters such as Git LFS, and, on Windows, files another program holds open. If one would, nothing is changed and it says why. Should Git still stop halfway, the panel takes away only files that are byte for byte what Git wrote and puts the old ones back only where nothing stands; a file someone edited meanwhile is left alone and named.
- **Undo the last commit.** Right after a commit, its notice carries an **Undo** button, and **Undo last commit** sits in the commit menu: the commit's files go back to Staged changes and its message back into the box (unless you are already writing a new one), with `git reset --soft`, so no edit is lost. It is refused, with the reason, once the commit is on a remote (undoing it would need a force push), for a merge commit (Undo merge is for those) and for the repository's first commit.
- **Plain words on hover.** Every group says what it holds when you hover its header (Staged changes: what your next commit will save), the main button says what it is about to do (Saves 3 staged files as a new commit on main. It stays on this computer until you push.), and so does each item of its menu.
- **A clean worktree says what comes next.** With nothing to commit, the Changes tab says where the branch stands and which button moves it on: commits not pushed yet, new commits to pull, both (Sync, which shows them and asks), a branch not published yet, or everything committed and matching its upstream.
- **Git's refusals in plain words.** When Git refuses, the notice first says what happened and what to do next, then Git's own line in brackets: the remote has commits you do not have, or both sides have new commits (Sync, in both cases), another Git command holds the repository's lock, a pull would overwrite your edits, Git does not know your name and email yet, Git could not sign in to the remote, or the remote could not be reached.
- **AI commit message.** The sparkle button in the commit box writes a message from the staged diff, with Orca's own prompt, using Claude Code or Codex (Orca's default agent when it is one of them). You read and edit it before committing.
- **Committed work stays in sight.** Below the files, **Outgoing** lists the branch's commits not pushed yet, **Incoming** those on its upstream not pulled yet (as the last fetch saw them), and **Recent commits** the ones before them, as Orca's Source Control graph marks them. A commit opens to its files, a file to its diff.
- **Branches and stashes.** The branch button opens the local branches to switch to, filtered as you type, picked by a click or Enter alike; a name that is no branch yet offers to create it. Git lets a branch be checked out in one worktree only, so a branch another worktree has (`main` in the project's own checkout, say) reads **open in worktree crm** and opens that worktree instead of failing. When uncommitted changes would be overwritten, nothing moves: the panel names the files and offers **Stash and switch** (untracked files included, the stash put back if the switch still fails) or Cancel, never a forced switch. What the switch did, or Git's reason when it could not, shows under the header on every tab. Stash every change, untracked files included, then apply (pop) or drop a stash; dropping asks first.
- **Stashes open to their files.** A stash opens like a commit: every file it holds with its status and lines, untracked files and edits that were only staged included, each opening its diff. Dropping one first names its files. All worktrees share one list of stashes, so the panel names a stash by its commit, never by its place: if another agent stashes or drops one meanwhile, yours is still the one applied or dropped. Applying a stash stages again what was staged, and a stash that conflicts or no longer fits stays on the list.
- **Every other branch in one view.** The **Branches vs main** section, folded until you open it, compares every other local branch with the branch the worktree is on (`main` when you are on it): how many commits it is ahead and behind, the files merging it would bring (and their lines once it is open), its worktree and the work there not committed yet, counted apart. A branch opens to its commits (each to its files and diffs), its files against the base and its worktree's uncommitted changes. A bot worker's branch carries the bot's icon and names the bot, the worker and its state. Branches with nothing left to merge are counted, not listed.
- **Merge them in one click.** Tick branches, or press **Merge all**, and the panel previews the merge first: `git merge-tree` merges each branch onto the ones before it without touching a ref or a file, so a branch that conflicts is found before anything happens, named with its files and left out, and the others go on. The preview lists each branch's commits and files. Nothing merges until you press **Merge**; then the base moves in one fast-forward to merge commits built exactly as the preview built them, on this machine only. **Undo merge** takes it all back in one step while nothing came after it and nothing was pushed. Uncommitted work in a branch's worktree is never merged and is named apart, and a base with uncommitted changes takes no merge.

### Pull requests

- **What blocks the merge.** One line, worst first: conflicts, failing checks, changes requested, out of date, checks running, review required, open conversations, or ready. The Merge button sits beside it, with the merge method, auto-merge, the admin bypass, draft and close one fold away.
- **Checks.** Failing checks first, each opening its log.
- **Conversation.** The pull request's images as thumbnails that open full size, then the description, reviews with their threads (Reply, Resolve, Open file), pushes and events, and a form to comment, approve or request changes.
- **Files and commits.** Changed files with their diffs, each opening in Orca's editor, and the commits.
- **Fix with agent.** For a failing check, a merge conflict or the unresolved review threads, the panel drafts one message with the failing log lines or every unresolved thread, without resolving any of them, lets you edit it and pick who gets it: an agent in the worktree on the pull request's branch (a fork's worktree included) or in the focused workspace, whose terminal it is pasted into, or, in a bot's context, the bot itself (see Orca bots).
- **What your agents talk about.** A pull request or an issue an agent named, in its terminal or in a bot's chat, carries a **Mentioned** tag in the list. One it asks you about (Claude Code's `AskUserQuestion`) carries a **Question** tag that quotes it until you answer.
- **Anywhere in Orca.** Any pull request in the list opens in the panel, with **Check out in Orca** to start a worktree on its branch, or **Open agent** when an agent already works on it. With no repository focused, the panel lists your review requests, your pull requests and your issues.

### Issues

An issue opens in the same panel with its labels, assignees, linked pull requests, images and conversation, and a form to comment, close or reopen it.

### Orca bots

A bot's chats all run in its home folder, which has no branch, so the panel shows the bot's work instead. A line on top names the bot.

- **The bot's pull requests.** Every pull request the bot's workers opened (`orca bot work list`) and its items link (`orca bot item list`), on any repository, sits above the list, each with the worker or item that links it and its chat. A row of a repository's list that the bot links carries the bot's tag.
- **Its repositories.** The list shows the first linked project's repository; with more than one (projects, or repositories its pull requests are on), chips switch between them. A bot that links no project says so and keeps your GitHub dashboard.
- **Its workers' worktrees.** The repository picker lists the worktrees of the bot's projects and every worktree its workers work in, on any project, marked with the worker's state and chat.
- **A worker's worktree.** When you focus one, the panel shows its branch, changes and pull request as usual, and names the bot's worker, its chat and its state.
- **Fix with agent.** On the bot's pull requests too. It offers the worker's agent in that pull request's worktree, and **Hand to the bot**, which sends the message as a handoff (`orca orchestration send --to bot:<id> --chat <chat> --type handoff`) to the chat that owns the item linking the pull request, else the Home chat; the bot picks the worker.
- **One chat or all of them.** Orca 1.4.285 does not tell plugins which chat is focused, so every chat of a bot shows the bot's whole work, and mentions come from all of its chats. On an Orca that names the focused chat (`activeAgent`, [stablyai/orca#56974](https://github.com/stablyai/orca/pull/56974)), the panel follows the chat on its own: that chat's pull requests first, its repository, its worker's worktree and its mentions.

[docs/bots.md](docs/bots.md) has the full audit, situation by situation.

### Orca's languages

The panel speaks Orca's language: every button, tab, notice and error the plugin writes follows the language set in Orca, in the eleven languages Orca's own interface ships. It reads the language again as it refreshes, so no reinstall is needed.

| Language            | Orca's code | Also matched       |
| ------------------- | ----------- | ------------------ |
| English             | `en`        | any other language |
| Simplified Chinese  | `zh`        | `zh-CN`, `zh-Hans` |
| Traditional Chinese | `zh-Hant`   | `zh-TW`, `zh-HK`   |
| Korean              | `ko`        |                    |
| Japanese            | `ja`        |                    |
| Spanish             | `es`        | `es-419`, `es-ES`  |
| French              | `fr`        |                    |
| Portuguese (Brazil) | `pt`        | `pt-BR`, `pt-PT`   |
| Russian             | `ru`        |                    |
| Turkish             | `tr`        |                    |
| German              | `de`        |                    |

- **Words developers use.** Each language keeps Git's terms the way its developers and Orca's own translation say them: commit, push and pull stay as they are in Turkish, Spanish and Portuguese, German says "vormerken" for staging like Orca, Japanese writes コミット and プッシュ, Chinese 提交 and 推送, and a pull request is a PR where Orca says so.
- **Plurals, numbers and times.** Counts take the language's plural forms (Russian's three included), numbers its digit grouping (1.234 in German), relative times and the rate limit's clock its own wording ("vor 3 Stunden", "3 時間前"), names are joined its way ("a, b and c", "a、b、c"), and French gets its space before a colon or question mark.
- **Always something to read.** A message a language lacks falls back to English on its own, and so does a language Orca does not ship. None of Orca's languages is written right to left, so the panel stays left to right.
- What comes from GitHub and Git themselves (titles, comments, a refusal's reason) stays as they wrote it, and so does the message Fix with agent drafts for the agent.

## Türkçe

Değişiklikler artık ilk sekme ve panel onunla açılır; Orca'nın kendi Kaynak Denetimi paneli gibi düzenlenmiştir. Her dosya satırı dosya türü simgesini, adını ve klasörünü, eklediği ve sildiği satırları (`+12 −3`) ve Git harfini gösterir. Bir dosyaya tıklamak diff'ini Orca'nın ana alanındaki kendi diff sekmesinde açar (ne kadar büyük olursa olsun); stage ve geri alma düğmeleri satırda kalır. Her grubun başlığı dosya sayısını ve satır toplamını gösterir, dosyaların hepsi altında adıyla listelenir; satır toplamı dosyaları olmadan asla görünmez: katlanmış grup sayısını adının yanında, katlanmış klasör, commit ya da branch kaç dosyası olduğunu (**14 dosya**), Branch'ler başlığı kaç branch olduğunu gösterir, satırlar dosyalar görününce çıkar. 500'den çok değişen satırın yarısından fazlası tek dosyadaysa başlığın altında soluk bir satır bunu söyler (**Çoğu package-lock.json (+4.500)**) ve o dosyanın diff'ini açar. Git'in hiçbir şeyini izlemediği yeni bir klasör tek satırdır (`gen/` · yeni klasör · 120 dosya) ve dosyalarına açılır. Klasörün içindeki başka bir Git checkout'u (Orca'nın projenin kendi checkout'u içinde tuttuğu `siren/`, `barb/` gibi worktree'ler) de tek satırdır, **sizin düzenlemeniz değil** diye işaretlenir ve başlıkta ayrı sayılır. Tümünü stage'e al bunları dışarıda bırakır; elle stage'e almak önce sorar, çünkü Git onu dosyalarıyla değil gömülü repository (gitlink) olarak kaydeder. Küme büyük ya da beklenmedikse (50'den çok dosya, 5.000'den çok satır ya da dışarıda kalan iç içe checkout'lar) Tümünü stage'e al önce ne alacağını özetler ve siz **N dosyayı stage'e al** demeden hiçbir şey almaz. Mesajın altındaki tek düğme sıradaki işi yapar (commit, tümünü stage'e al, push, yayınla, pull ya da sync); push, pull, fetch, amend, stash ve **Son commit'i geri al** onun menüsündedir. Commit'ten hemen sonra bildirimdeki **Geri al** butonu da aynısını yapar: commit'in dosyaları stage'e, mesajı kutuya döner (`git reset --soft`, hiçbir değişiklik kaybolmaz); commit remote'taysa, merge commit'iyse ya da deponun ilk commit'iyse gerekçesiyle reddedilir. Bir grubun başlığının üstüne gelince ne tuttuğunu, ana düğmenin üstüne gelince ne yapacağını sade bir dille söyler; menüdeki her öğe de öyle. Commit edilecek bir şey yokken sekme branch'in nerede durduğunu ve hangi düğmenin onu ilerleteceğini söyler (push edilmemiş commit'ler, pull edilecek yeni commit'ler, ikisi birden ya da henüz yayınlanmamış bir branch). Git bir işi reddettiğinde bildirim önce ne olduğunu ve sırada ne yapılacağını söyler, Git'in kendi satırı parantez içinde kalır: remote'ta sizde olmayan commit'ler var, branch ve remote ikisi de ilerlemiş, başka bir Git komutu kilidi tutuyor, pull değişikliklerinizin üzerine yazacak, Git adınızı ve e-postanızı bilmiyor, giriş yapılamadı ya da remote'a ulaşılamadı. Katlanmış **main ile branch'ler** bölümü diğer tüm branch'leri ve worktree'leri gösterir: ileride ve geride oldukları commit'ler, satırlar, worktree'de commit edilmemiş işler ve bot worker'ının branch'iyse hangi bota ait olduğu. Seçilen branch'ler ya da tümü önce önizlenir: çakışan branch dosyalarıyla adlandırılıp dışarıda bırakılır, gerisi onayınla yalnızca bu makinede merge edilir ve **Merge'ü geri al** hepsini tek adımda geri alır. Hiçbir şey push edilmez, commit edilmemiş iş asla merge edilmez.

Her sekmenin (Değişiklikler, Pull request'ler, Issue'lar) en üstünde yan yana iki küçük buton durur: gösterilen repo (`crm`) ve branch'i (`main`). Uzun adlar kısaltılır, tamamı ipucunda görünür. Her biri kendi listesini sayfanın üstünde açar: uzun listede filtre alanı, ok tuşları ve Enter ile seçim, Esc ya da dışarı tıklama ile kapanır; biri açılınca diğeri kapanır. Repo listesi projenin tüm worktree'lerini gösterir: commit edilmemiş değişikliği olanlar sayısıyla işaretlenir, en son değişen en üsttedir. Liste varsayılan olarak kapalıdır ve kapalıyken yer kaplamaz. Branch listesinde yazdığın ad yoksa onu oluşturmayı önerir. Git bir branch'i yalnızca bir worktree'de açtırdığı için başka bir worktree'de açık branch (örneğin projenin kendi checkout'undaki `main`) **crm worktree'sinde aç** diye görünür ve hata yerine o worktree'yi açar. Commit edilmemiş değişiklikler geçişi engellerse hiçbir şey değişmez: panel dosyaları adlandırır ve **Stash'le ve geç** ya da Vazgeç seçeneklerini sunar; zorla geçiş asla yapılmaz. Sonuç ya da Git'in gerekçesi her sekmede başlığın altında görünür.

Commit menüsündeki **Önce en yeni** (uzun listede filtrenin yanındaki saat) her grubu dosyaların diske en son yazıldığı zamana göre sıralar ve ne kadar önce olduğunu gösterir (**2 dk önce**). Silinen dosyanın zamanı yoktur, en sona gider. Fare listenin üzerindeyken satırlar yer değiştirmez. Seçim hatırlanır.

20'den çok değişmiş dosya varken küçük bir alan, dosyaları adının ya da klasörünün herhangi bir parçasıyla bulur. Her grup eşleşenlere daralır, başlıklar **214 dosyadan 7 tanesi** diye yazar. Filtre açıkken stage'e alma yalnızca ekrandaki dosyaları etkiler ve bunu söyler (**Görünen 7 dosyayı stage'e al**); geri alma ve silme ise yalnızca dosyanın kendi satırından yapılır. Esc ya da çarpı her şeyi eski haline getirir.

Stash'ler commit gibi dosyalarına açılır: içindeki her dosya durumu ve satırlarıyla listelenir (izlenmeyen dosyalar ve yalnızca stage'de kalmış düzenlemeler dahil), her dosya diff'ini açar. Silmeden önce panel dosyaları adlandırır. Stash listesi tüm worktree'lerde ortaktır; liste bu arada kaysa bile baktığınız stash uygulanır ya da silinir. Çakışan bir stash listeden silinmez.

Stage'e alınıp sonra yeniden düzenlenen dosya hem Stage'deki değişiklikler'de hem Değişiklikler'de görünür; nedeni de yazar: ilkinde **stage'den sonra da düzenlendi**, ikincisinde **stage'de de var**. Sonraki düzenlemeler, dosya yeniden stage'e alınana kadar bir sonraki commit'e girmez.

Aynı deponun başka bir worktree'sinde de commit edilmemiş düzenlemesi olan dosya küçük bir etiket taşır: **siren içinde de** (ya da **2 worktree'de daha**). İpucu bu worktree'leri adlandırır ve düzenlemelerin merge edilince çakışabileceğini söyler; etikete tıklamak o worktree'yi, birden çoksa kısa bir liste gösterir, satırın kalanı yine diff'i açar. Ortak dosya yoksa etiket de yoktur. Yalnızca commit edilmemiş dosyalar karşılaştırılır.

**Senkronize et**, hem sizde hem remote'ta yeni commit varken de işi bitirir. Önce fetch eder ve yenilikleri gösterir: **origin/main üzerinde 2 yeni commit var (5 dosya). Sizin 3 commit'inizle birleştirilsin mi?** Dosyaların hepsi adıyla listelenir, her biri diff'ine açılır. **Birleştir** yalnızca bu bilgisayarda bir merge commit'i oluşturur; ardından ana düğme Push olur, yani push her zaman ayrı bir tıklamadır ve **Merge'ü geri al** push edilene kadar çalışır. İki taraf aynı yeri değiştirdiyse panel dosyaları adlandırır, hiçbir şeyi değiştirmez ve ajandan ne istemeniz gerektiğini söyler. İzlenen dosyalarda commit edilmemiş değişiklik varken, önizlemeden sonra iki taraftan biri değiştiyse ya da Git'in izlemediği bir dosyanın (`.env` gibi yok sayılanlar dahil) üzerine yazılacaksa birleştirmez. Rebase, reset, stash ya da force asla kullanılmaz. Pull, Senkronize et ya da branch merge'ü bir dosyaya dokunmadan önce panel, Git'i yarıda bırakabilecek şeyleri dener (hook'lar, Git LFS gibi filtreler, Windows'ta başka bir programda açık dosyalar); biri engelliyorsa hiçbir şeyi değiştirmez ve nedenini söyler. Git yine de yarıda kalırsa yalnızca onun yazdığı dosyalar geri alınır; bu sırada birinin düzenlediği dosyaya dokunulmaz ve adı söylenir.

Orca botlarında panel üstte botu adlandırır ve botun işlerinin ve item'larının bağladığı tüm pull request'leri (başka repolardakiler dahil) **CRM botunun pull request'leri** gibi bir bölümde listeler. Repo seçicisi botun worker'larının çalıştığı worktree'leri de (her projeden) worker'ın durumu ve sohbetiyle gösterir; birden çok reposu olan botta repolar arasında geçiş çipleri çıkar. **Ajanla düzelt** botun pull request'lerinde de çalışır: o pull request'in worktree'sindeki worker'a yapıştırır ya da **Bota devret** ile mesajı, pull request'i bağlayan item'ın sohbetine (yoksa Home sohbetine) devir olarak gönderir. Orca 1.4.285 eklentilere hangi sohbetin açık olduğunu söylemediği için botun tüm sohbetleri aynı görünür; Orca bunu söylemeye başladığında (`activeAgent`) panel her sohbeti kendi pull request'leri, reposu ve worker'ıyla gösterir. Altta **Giden** (henüz push edilmemiş), **Gelen** (henüz pull edilmemiş) ve **Son commit'ler** listelenir; her commit dosyalarına, her dosya diff'ine açılır. Commit kutusundaki ışıltı butonu stage'deki değişikliklerden Claude Code ya da Codex ile commit mesajı yazar; Commit & Push, amend, Sync, stash ve branch değiştirme de buradadır.

Git Workbench, Orca'nın arayüzünün geldiği on bir dilin hepsinde çalışır. Orca Türkçe çalışırken panelin tamamını Türkçe gösterir: sekmeler, butonlar, boş durumlar, bildirimler ve eklentinin kendi yazdığı hata mesajları. Geliştiricilerin Türkçede de kullandığı Git terimleri (commit, push, pull, branch, stage, merge, pull request, issue) olduğu gibi kalır. Orca'nın dili değişince yeniden kurmak gerekmez; panel bir sonraki yenilemede yeni dile geçer. GitHub'dan ve Git'ten gelen içerik (başlıklar, yorumlar, Git'in ret gerekçesi) yazıldığı gibi kalır; **Ajanla düzelt** (Fix with agent) butonunun ajana hazırladığı mesaj da İngilizce kalır.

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
- **Your checkout.** The Changes tab runs `git` in the worktree picked with the repository button, which must be one of the focused project's worktrees (or a bot's projects', or a worktree one of its workers works in), and only on files `git status` lists there and commits its log lists. It writes only when you press a button, never force-pushes, refuses to amend a commit already on a remote, and pulls only by fast-forward, never over a file Git does not track. While it merges or pulls, it keeps copies of the files that change in the system's temp folder, and removes them after. Sync combines your branch with its upstream only when you confirm its preview. A merge of other branches is previewed with `git merge-tree`, which writes no ref, and made only when you confirm it: the base fast-forwards to merge commits built as the preview built them (refused if the base or a branch moved since), nothing is pushed, and Undo merge (`git reset --keep`) is refused once the merge is on a remote. Clicking a file runs `orca file diff`, which opens the diff tab in Orca.
- **AI commit messages.** Only when you press the sparkle button, the plugin runs your own Claude Code (`claude -p`, no tools, hooks or MCP servers) or Codex (`codex exec`, read-only, ephemeral) in that worktree and hands it the staged file list and diff, as Orca's own Generate button does. The agent sends them to its provider under your account. Orca offers plugins no text generation of its own, so this is the agent's CLI, not Orca's setting.
- **Orca** (`workspace:read`, `agent:read`). It reads your workspaces, their terminals and agents to follow the focused one. `workspace:write` lets Open agent and Check out in Orca switch to that tab.
- **Terminals** (`terminal:read`, `terminal:send`). To find the pull requests your agents name, it reads what the focused workspace's terminals show when an agent ends a turn and what a bot's chat says, and sends GitHub only the `owner/repo#number` references it found. It types into a terminal only when you press Send in Fix with agent, into the agent you picked.
- **Bots.** In a bot's home or a worker's worktree it reads the bot's `bot.json` and runs `orca bot chats`, `orca bot work list` and `orca bot item list`, which only read. It sends a bot a message (`orca orchestration send --type handoff`) only when you press Hand to the bot.
- **Tool hooks.** It hears Claude Code's `AskUserQuestion` calls through Orca's tool hooks, and never changes or blocks them.
- **Storage** (`storage:own`). It keeps the questions agents asked, the commit message you are writing for each worktree, whether the Changes tab was open and whether files are listed newest first in its own storage, so they are still there when you come back.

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
- A bot's chats look alike to the panel until Orca names the focused chat, and a bot or worktree on another host or paired server is not shown, since `git` runs on this machine. Orca's own bot pages are not followed. [docs/bots.md](docs/bots.md) says why.
- Switching branch never forces: `git switch` without `--force` or `--merge`. A stash made by **Stash and switch** stays in the stash list, named after both branches, until you apply it.
- Git's refusals are explained in plain words when Git writes them in English, as it does unless it was set to another language; otherwise Git's own line shows alone. Undo last commit checks the remotes as the last fetch saw them.
- The **also in** tag compares uncommitted files only, among the worktrees the repository button lists, as that list last read them (about every 15 seconds while Changes shows) and up to 2,000 files in each.
- Stashes belong to the repository, so every worktree of it lists the same ones, each marked with the branch it was made on.
- File-type icons are the panel's own small set: Orca tells plugins no active icon theme, so the Material Icon theme you may have installed is not used. A type the set does not know shows a plain file.
- A diff shown in the panel comes 1,500 lines (at most 300 KB) at a time. Untracked files larger than 64 MB show no line count.
- The branches view lists the newest 40 branches with something to merge, each with its newest 50 commits and first 1,000 files. A merge goes into the branch the shown worktree is on, so merging into `main` is done from a worktree on `main` (the project's own checkout). It needs Git 2.38 or newer for `git merge-tree --write-tree`. The merge commits are written with `git commit-tree`, so commit hooks do not run for them. A branch whose merge conflicts is never half-merged: resolve it by hand.

## Develop

```sh
npm ci
scripts/orca-types.sh .
npm run check
npm test
orca plugin dev watch .
```

Each language is a table in `src/locales`, checked against `src/locales/en.ts` by the compiler (every key, the same arguments) and by `src/i18n.test.ts` (no argument dropped, every closed choice written). `npm ci` writes no symlinks (see `.npmrc`): Orca refuses a plugin folder that holds one, and `orca plugin dev watch .` loads this folder as it is.

## Credits

Git Workbench started as a fork of [Pull Requests for GitHub](https://github.com/ablause/orca-github-pull-requests) by [ablause](https://github.com/ablause), which built the pull request, review, issue and Fix with agent panel. This plugin adds the Changes tab (stage, commit, push and pull), Orca bots, every language Orca ships, and Windows support.

## License

[MIT](LICENSE), copyright ablause and mustafakylmz. The bundled Preact, htm and Lucide icons keep their own licenses, in `src/vendor`.
