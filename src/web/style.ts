// Orca's own sidebar views, measured on its native Checks panel: the sidebar surface (`--card`,
// #171717) rather than the window background, 12 px text with 11 and 10 px metadata, circled
// status icons, uppercase section labels with count pills, segmented tabs on a darker track, and
// bordered cards for comments. Fallbacks only show before Orca's tokens arrive.
export const STYLES = `
:root {
  --surface: var(--orca-card, #171717);
  --track: var(--orca-background, #0a0a0a);
  --fg: var(--orca-card-foreground, var(--orca-foreground, #f0f0f0));
  --muted-fg: var(--orca-muted-foreground, #acacac);
  --muted: var(--orca-muted, #262626);
  --hover: var(--orca-accent, #404040);
  --border: var(--orca-border, #ffffff12);
  --input: var(--orca-input, #ffffff26);
  --primary: var(--orca-primary, #e5e5e5);
  --primary-fg: var(--orca-primary-foreground, #171717);
  --destructive: var(--orca-destructive, #ff6568);
  --ring: var(--orca-ring, #a1a1a1);
  --radius: 6px;
  --success: #22c55e;
  --success-text: #4ade80;
  --merge: #16a34a;
  --merge-hover: #15803d;
  --warning: #eab308;
  --merged: #a78bfa;
  --asked: var(--warning);
  color-scheme: dark;
}
:root.light {
  --success: #16a34a;
  --success-text: #147638;
  --warning: #ca8a04;
  --merged: #7c3aed;
  /* the bar and icons of a question are thin marks: on a light ground they need more than the fill's amber */
  --asked: #a16207;
  color-scheme: light;
}
* { box-sizing: border-box; }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--muted-fg) 30%, transparent); border: 3px solid transparent; border-radius: 999px; background-clip: padding-box; }
::-webkit-scrollbar-thumb:hover { background-color: color-mix(in srgb, var(--muted-fg) 50%, transparent); }
::-webkit-scrollbar-corner { background: transparent; }
/* what is scrolled to or focused stops below the pinned pickers and tabs */
html { scroll-padding-top: 86px; }
html, body { margin: 0; background: var(--surface); color: var(--fg); }
body {
  font: 12px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}
button, select, textarea, input { font: inherit; color: inherit; }
code, pre, .mono { font-family: "SF Mono", SFMono-Regular, ui-monospace, Menlo, monospace; }
a { color: inherit; }
.icon { flex: none; display: block; }
.muted { color: var(--muted-fg); }
.xs { font-size: 11px; }
.xxs { font-size: 10px; }
.truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.grow { flex: 1; min-width: 0; }
.row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.wrap { flex-wrap: wrap; }
.stack { display: flex; flex-direction: column; gap: 10px; }
.tone-success { color: var(--success); }
.tone-danger { color: var(--destructive); }
.tone-warning { color: var(--warning); }
.tone-done { color: var(--merged); }
.tone-neutral { color: var(--muted-fg); }
.add { color: var(--success-text); }
.del { color: var(--destructive); }
.spin { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }

main { padding: 0 10px 16px; }

/* section labels, as Orca's COMMENTS heading */
.section-head { display: flex; align-items: center; gap: 6px; color: var(--fg); }
.section-label { font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; margin: 0; }
.pill { min-width: 18px; height: 16px; padding: 0 5px; border-radius: 999px; background: var(--muted); color: var(--muted-fg); font-size: 10px; line-height: 16px; text-align: center; font-variant-numeric: tabular-nums; }
.pill.accent { background: var(--primary); color: var(--primary-fg); margin-left: 4px; }
.tag { display: inline-flex; align-items: center; gap: 3px; height: 16px; padding: 0 5px; border-radius: 3px; background: var(--muted); color: var(--fg); font-size: 10px; font-weight: 500; white-space: nowrap; }
.tab .tag { margin-left: 2px; }
.bot-line { display: flex; align-items: center; gap: 5px; margin: 0; padding: 4px 6px 0; min-width: 0; }
.repo-chips { flex-wrap: wrap; }
.tag.asked { background: color-mix(in srgb, var(--warning) 22%, transparent); }
.tag.asked .icon { color: var(--asked); }
.pr-id .tag { height: 16px; }

/* the state badge, as Orca's OPEN */
.badge { display: inline-flex; align-items: center; height: 16px; padding: 0 5px; border-radius: 3px; font-size: 9px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; border: 1px solid; }
.badge.success { color: var(--success-text); border-color: color-mix(in srgb, var(--success) 35%, transparent); background: color-mix(in srgb, var(--success) 12%, transparent); }
.badge.done { color: var(--merged); border-color: color-mix(in srgb, var(--merged) 35%, transparent); background: color-mix(in srgb, var(--merged) 12%, transparent); }
.badge.danger { color: var(--destructive); border-color: color-mix(in srgb, var(--destructive) 35%, transparent); background: color-mix(in srgb, var(--destructive) 12%, transparent); }
.badge.neutral { color: var(--muted-fg); border-color: var(--input); background: var(--muted); }

/* buttons */
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 24px; padding: 0 8px;
  border-radius: 4px; border: 1px solid transparent; background: transparent; font-size: 11px; font-weight: 500;
  white-space: nowrap; cursor: pointer;
}
button:focus-visible, a:focus-visible { outline: 1px solid var(--ring); outline-offset: 1px; }
.btn:disabled, .icon-btn:disabled { opacity: .5; cursor: default; }
.btn.primary { background: var(--primary); color: var(--primary-fg); }
.btn.primary:hover:not(:disabled) { opacity: .9; }
.btn.outline { border-color: var(--input); }
.btn.outline:hover:not(:disabled), .btn.ghost:hover:not(:disabled) { background: var(--muted); }
.btn.merge { background: var(--merge); color: #fff; }
.btn.merge:hover:not(:disabled) { background: var(--merge-hover); }
.btn.danger { background: var(--destructive); color: #fff; }
.btn.danger-text { color: var(--destructive); }
.btn.sm { height: 22px; padding: 0 7px; }
.icon-btn {
  display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; flex: none;
  border-radius: 4px; border: 0; background: transparent; color: var(--muted-fg); cursor: pointer;
}
.icon-btn:hover:not(:disabled) { background: var(--muted); color: var(--fg); }
.icon-btn.asked, .icon-btn.asked:hover:not(:disabled) { color: var(--asked); }
.icon-btn.danger:hover:not(:disabled) { color: var(--destructive); }
select, textarea, input:not([type]) {
  width: 100%; background: var(--track); border: 1px solid var(--border); border-radius: var(--radius);
  padding: 6px 8px; font-size: 12px;
}
select { height: 24px; padding: 0 6px; font-size: 11px; }
textarea { resize: vertical; min-height: 56px; }
textarea:focus, select:focus, input:not([type]):focus { outline: none; border-color: var(--ring); }
input:not([type]) { height: 24px; padding: 0 8px; }

/* the header of every tab: the repository and its branch, each opening its list over the page */
.pickbar {
  position: sticky; top: 0; z-index: 4; display: flex; align-items: center; gap: 4px; height: 36px; margin: 0 -4px;
  background: var(--surface); border-bottom: 1px solid var(--border);
}
.pick-btn {
  display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 48%; height: 24px; padding: 0 6px;
  border: 1px solid var(--border); border-radius: 4px; background: none; cursor: pointer; font-size: 12px; font-weight: 600; color: var(--fg);
}
.pick-btn:hover, .pick-btn[aria-expanded="true"] { background: var(--muted); }
.pick-btn:focus-visible { outline: none; border-color: var(--ring); }
.pick-btn .ahead { font-weight: 400; flex: none; }
.pick-pop {
  position: absolute; top: calc(100% + 2px); left: 0; right: 0; z-index: 5; display: flex; flex-direction: column; gap: 4px;
  max-height: min(60vh, 420px); padding: 4px; border: 1px solid var(--border); border-radius: var(--radius);
  background: var(--surface); box-shadow: 0 8px 24px rgb(0 0 0 / .35);
}
.pick-search { flex: none; }
.pick-list { margin: 0; overflow: auto; }
.list-row.active { background: var(--muted); outline: 1px solid var(--ring); outline-offset: -1px; }
main.has-pickbar .tabbar { top: 36px; }
main.has-pickbar .topbar { top: 82px; }
.switch-notice { margin: 6px 0 2px; }
.switch-notice .btn { flex: none; }
.composer-box { position: relative; }
.composer-box textarea { padding-right: 30px; }
.composer-box .ai { position: absolute; top: 4px; right: 4px; }

/* header */
.topbar { position: sticky; top: 46px; z-index: 2; background: var(--surface); display: flex; align-items: center; gap: 2px; margin: 0 -4px; padding: 6px 0; }
.topbar .back { padding: 0 4px; color: var(--muted-fg); }
.topbar .back:hover { color: var(--fg); }
.header { padding: 2px 0 10px; display: flex; flex-direction: column; gap: 6px; }
.pr-id { display: flex; align-items: center; gap: 8px; }
.pr-id .number { font-size: 13px; font-weight: 600; }
h1 { font-size: 13px; font-weight: 600; line-height: 1.45; margin: 0; overflow-wrap: anywhere; }
.branches { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; font-size: 10px; color: var(--muted-fg); }
.meta-row { display: flex; align-items: center; gap: 4px 8px; flex-wrap: wrap; }
.label { display: inline-flex; align-items: center; gap: 4px; height: 18px; padding: 0 6px; border: 1px solid var(--border); border-radius: 999px; font-size: 10px; }
.label .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.linked { display: flex; flex-direction: column; gap: 2px; font-size: 11px; }
.linked > .muted { font-size: 10px; }
.linked-item { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 2px 4px; margin: 0 -4px; border: 0; border-radius: 4px; background: transparent; cursor: pointer; text-align: left; }
.linked-item:hover { background: var(--muted); }
.state-tabs { display: flex; gap: 12px; align-items: center; font-size: 11px; }
.state-tabs { gap: 4px; margin-left: -6px; }
.state-tabs button { display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 6px; border: 0; border-radius: 4px; background: none; cursor: pointer; color: var(--muted-fg); font-weight: 500; }
.state-tabs button[aria-pressed="true"] { color: var(--fg); background: var(--muted); font-weight: 600; }
.list.pin { padding-bottom: 6px; border-bottom: 1px solid var(--border); }
.mark { display: inline-flex; }
.state-tabs button:hover { color: var(--fg); }
.ref { font-family: "SF Mono", ui-monospace, Menlo, monospace; font-size: 10px; background: var(--muted); border-radius: 3px; padding: 0 4px; color: var(--fg); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* status card: its head is the bar Orca puts over a check group */
.status { border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; }
.status-head { display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 8px; min-height: 32px; background: color-mix(in srgb, var(--muted) 55%, transparent); }
.status-head .summary { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; background: none; border: 0; padding: 0; cursor: pointer; text-align: left; font-size: 11px; font-weight: 500; }
.status-head .summary:disabled { cursor: default; }
.status-body { border-top: 1px solid var(--border); padding: 2px 0; }
.status-line { display: flex; align-items: flex-start; gap: 8px; padding: 6px 10px; font-size: 12px; }
.status-line .icon { margin-top: 2px; }
.status-line .text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.status-foot { border-top: 1px solid var(--border); padding: 8px 10px; display: flex; flex-direction: column; gap: 8px; }

/* segmented tabs on a darker track, as Orca's All / Humans / Bots */
.tabs { display: flex; gap: 2px; padding: 2px; background: var(--track); border: 1px solid var(--border); border-radius: var(--radius); overflow-x: auto; }
.tab { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 24px; padding: 0 8px; border: 0; border-radius: 4px; background: transparent; color: var(--muted-fg); font-size: 11px; font-weight: 500; cursor: pointer; white-space: nowrap; }
.tab:hover { color: var(--fg); }
.tab.active { background: var(--muted); color: var(--fg); }
.count { font-size: 11px; font-variant-numeric: tabular-nums; }

/* the panel's own tabs, pinned below the pickers on every view: in a narrow sidebar their words are cut, never a tab */
.tabbar { position: sticky; top: 0; z-index: 3; height: 46px; margin: 0 -10px; padding: 8px 10px; background: var(--surface); }
.tabbar .tab { flex: 1 1 auto; min-width: 0; }

/* list rows, as Orca's check rows */
.list { display: flex; flex-direction: column; margin: 0 -4px; }
.list-row {
  display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px; padding: 4px; border: 0; border-radius: 4px;
  background: transparent; text-align: left; cursor: pointer;
}
.list-row:hover:not(:disabled) { background: var(--muted); }
.list-row:disabled { cursor: default; }
.list-row .body { display: flex; flex-direction: column; gap: 0; flex: 1; min-width: 0; }
.list-row .primary { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.list-row .secondary { font-size: 10px; color: var(--muted-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.list-row.current { background: var(--muted); }
.list-row.asked { position: relative; }
.list-row.asked::before { content: ""; position: absolute; left: -4px; top: 6px; bottom: 6px; width: 2px; border-radius: 1px; background: var(--asked); }
.list-row .side { font-size: 11px; color: var(--muted-fg); white-space: nowrap; display: flex; gap: 6px; align-items: center; }

/* conversation: bordered cards, as Orca's comment cards */
.timeline { display: flex; flex-direction: column; gap: 8px; }
.card { border: 1px solid var(--border); border-radius: var(--radius); }
.card-head { display: flex; align-items: center; gap: 8px; padding: 8px 10px; }
.card-head .who { display: flex; flex-direction: column; min-width: 0; }
.card-head .who strong { font-size: 12px; font-weight: 600; }
.card-head .who span { font-size: 10px; color: var(--muted-fg); }
.card-body { border-top: 1px solid var(--border); padding: 8px 10px 10px; display: flex; flex-direction: column; gap: 8px; }
.avatar { width: 20px; height: 20px; border-radius: 50%; flex: none; background: var(--muted); display: inline-flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 600; color: var(--muted-fg); overflow: hidden; }
.avatar img { width: 100%; height: 100%; display: block; }
.event { display: flex; align-items: flex-start; gap: 8px; padding: 2px 10px; font-size: 11px; color: var(--muted-fg); }
.event .icon { margin-top: 2px; }
.event strong { color: var(--fg); font-weight: 500; }
.clamp { position: relative; max-height: 300px; overflow: hidden; }
.clamp::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 44px; background: linear-gradient(transparent, var(--surface)); }
.reactions { display: flex; gap: 4px; flex-wrap: wrap; }
.chip { height: 20px; border: 1px solid var(--border); border-radius: 999px; background: transparent; padding: 0 7px; font-size: 10px; cursor: pointer; color: var(--muted-fg); }
.chip.mine { border-color: var(--ring); color: var(--fg); background: var(--muted); }
.thread { border: 1px solid var(--border); border-radius: var(--radius); }
.thread-head { display: flex; align-items: center; gap: 6px; width: 100%; padding: 5px 8px; border: 0; background: transparent; cursor: pointer; text-align: left; font-size: 11px; }
.thread-head:hover { background: var(--muted); }
.thread-head .chev { color: var(--muted-fg); }
.thread-body { border-top: 1px solid var(--border); padding: 8px; display: flex; flex-direction: column; gap: 10px; }
.thread-comment { display: flex; flex-direction: column; gap: 4px; }
.thread-comment .meta { display: flex; align-items: center; gap: 6px; font-size: 10px; color: var(--muted-fg); }
.thread-comment .meta strong { color: var(--fg); font-size: 11px; }
.composer { display: flex; flex-direction: column; gap: 6px; padding-top: 4px; }
.fix { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
.drawer { width: 100%; display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--track); }
.notice { margin: 0; padding: 6px 10px; border-radius: var(--radius); font-size: 11px; border: 1px solid var(--border); }
.notice.danger { border-color: color-mix(in srgb, var(--destructive) 30%, transparent); background: color-mix(in srgb, var(--destructive) 10%, transparent); color: var(--destructive); }
.notice.success { border-color: color-mix(in srgb, var(--success) 25%, transparent); background: color-mix(in srgb, var(--success) 10%, transparent); }
.notice.warning { border-color: color-mix(in srgb, var(--warning) 25%, transparent); background: color-mix(in srgb, var(--warning) 10%, transparent); }
.empty { padding: 24px 8px; text-align: center; color: var(--muted-fg); font-size: 12px; margin: 0; }

/* image strip */
.images { display: flex; flex-direction: column; gap: 6px; }
.strip { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; }
.thumb { flex: none; height: 88px; min-width: 56px; max-width: 150px; padding: 0; border: 1px solid var(--border); border-radius: var(--radius); background: var(--track); overflow: hidden; cursor: zoom-in; display: flex; align-items: center; justify-content: center; }
.thumb img { height: 100%; width: auto; max-width: 150px; object-fit: cover; display: block; }
.thumb:hover { border-color: var(--ring); }

/* diffs */
.diff { margin: 0; overflow-x: auto; font-size: 10.5px; line-height: 1.6; border: 1px solid var(--border); border-radius: var(--radius); background: var(--track); }
.diff .line { display: block; white-space: pre; padding: 0 8px; }
.diff .add { background: color-mix(in srgb, var(--success) 14%, transparent); color: inherit; }
.diff .del { background: color-mix(in srgb, var(--destructive) 14%, transparent); color: inherit; }
.diff .hunk { color: var(--muted-fg); }
.file-status { width: 12px; text-align: center; font-size: 10px; font-weight: 700; flex: none; }

/* GitHub's rendered bodies, in Orca's type */
.markdown-body { font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.markdown-body > :first-child { margin-top: 0; }
.markdown-body > :last-child { margin-bottom: 0; }
.markdown-body p, .markdown-body ul, .markdown-body ol, .markdown-body table, .markdown-body pre, .markdown-body blockquote, .markdown-body details { margin: 0 0 8px; }
.markdown-body h1, .markdown-body h2, .markdown-body h3 { font-size: 12px; font-weight: 600; margin: 12px 0 4px; }
.markdown-body h4, .markdown-body h5, .markdown-body h6 { font-size: 11px; font-weight: 600; margin: 10px 0 4px; color: var(--muted-fg); }
.markdown-body ul, .markdown-body ol { padding-left: 18px; }
.markdown-body li + li { margin-top: 2px; }
.markdown-body a { color: var(--fg); text-decoration: underline; text-decoration-color: var(--muted-fg); text-underline-offset: 2px; }
.markdown-body code { font-size: 11px; background: var(--muted); border-radius: 3px; padding: 1px 4px; }
.markdown-body pre { background: var(--track); border: 1px solid var(--border); border-radius: var(--radius); padding: 8px 10px; overflow-x: auto; font-size: 11px; }
.markdown-body pre code { background: none; padding: 0; }
.markdown-body blockquote { border-left: 2px solid var(--input); padding-left: 10px; color: var(--muted-fg); }
.markdown-body table { border-collapse: collapse; display: block; overflow-x: auto; font-size: 11px; }
.markdown-body th, .markdown-body td { border: 1px solid var(--border); padding: 3px 7px; }
.markdown-body th { background: var(--muted); font-weight: 600; }
.markdown-body hr { border: 0; border-top: 1px solid var(--border); }
.markdown-body details > summary { cursor: pointer; }
.markdown-body .task-list-item { list-style: none; }
.markdown-body .contains-task-list { padding-left: 2px; }
.markdown-body .markdown-alert { border-left: 2px solid var(--ring); padding: 2px 10px; margin-bottom: 8px; }
.markdown-body .markdown-alert-warning, .markdown-body .markdown-alert-caution { border-left-color: var(--warning); }
.markdown-body .user-mention, .markdown-body .team-mention { font-weight: 600; text-decoration: none; }
.markdown-body img { max-width: 100%; height: auto; border-radius: 4px; cursor: zoom-in; vertical-align: middle; border: 1px solid var(--border); }
.markdown-body img.loading { min-width: 64px; min-height: 40px; background: var(--muted); }
.markdown-body img.failed { cursor: pointer; min-height: 24px; padding: 4px; border-style: dashed; }
.markdown-body .pl-k, .markdown-body .pl-en { color: #ff7b72; }
.markdown-body .pl-s, .markdown-body .pl-pds { color: #a5d6ff; }
.markdown-body .pl-c { color: var(--muted-fg); }
.markdown-body .pl-c1, .markdown-body .pl-v { color: #79c0ff; }
.markdown-body .pl-smi, .markdown-body .pl-ent { color: #7ee787; }
:root.light .markdown-body .pl-k, :root.light .markdown-body .pl-en { color: #cf222e; }
:root.light .markdown-body .pl-s, :root.light .markdown-body .pl-pds { color: #0a3069; }
:root.light .markdown-body .pl-c1, :root.light .markdown-body .pl-v { color: #0550ae; }
:root.light .markdown-body .pl-smi, :root.light .markdown-body .pl-ent { color: #116329; }

/* small pieces */
.chev { transition: transform .15s; }
.chev.open { transform: rotate(90deg); }
@media (prefers-reduced-motion: reduce) { .chev { transition: none; } }
.commit-line { display: flex; align-items: center; gap: 8px; width: 100%; padding: 1px 0; border: 0; background: none; cursor: pointer; text-align: left; font-size: 11px; color: var(--fg); }
.commit-line:hover .truncate { text-decoration: underline; }

/* the Changes tab, as Orca's Source Control: folding groups, file rows with their type, lines and letter */
.groups { display: flex; flex-direction: column; gap: 2px; margin: 0 -6px; }
.group { display: flex; flex-direction: column; }
.section-bar { display: flex; align-items: center; min-height: 26px; padding-right: 2px; border-radius: 4px; }
.section-bar:hover { background: var(--muted); }
.section-toggle { display: flex; align-items: center; gap: 5px; flex: 1; min-width: 0; height: 26px; padding: 0 4px; border: 0; background: none; cursor: pointer; text-align: left; color: var(--fg); }
.section-toggle .section-label { color: color-mix(in srgb, var(--fg) 75%, transparent); }
.files { display: flex; flex-direction: column; }
.files.nested { padding-left: 16px; }
.file-row { position: relative; display: flex; align-items: center; border-radius: 4px; }
.file-row:hover, .file-row:focus-within { background: var(--muted); }
.file-main { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; height: 24px; padding: 0 8px 0 18px; border: 0; background: none; text-align: left; cursor: pointer; color: var(--fg); }
.file-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.file-name { color: var(--fg); }
.file-name.gone { text-decoration: line-through; color: var(--muted-fg); }
.file-dir { margin-left: 6px; font-size: 11px; color: var(--muted-fg); }
.file-icon text { pointer-events: none; }
.file-icon.plain { color: var(--muted-fg); }
.counts { flex: none; font-size: 10px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.counts.strong { font-size: 11px; }
.counts .add { color: var(--success-text); }
.counts .del { color: var(--destructive); }
/* the actions cover the counts on hover, as Orca's row overlay does */
.row-actions { display: none; align-items: center; gap: 0; flex: none; }
.file-row .row-actions { position: absolute; right: 22px; top: 0; bottom: 0; background: var(--muted); padding-left: 4px; }
.file-row:hover .row-actions, .file-row:focus-within .row-actions, .section-bar:hover .row-actions, .section-bar:focus-within .row-actions { display: flex; }
.row-actions .icon-btn { width: 22px; height: 22px; }
.file-row.tagged .file-main { padding-right: 6px; }
/* as wide as the row's actions, which cover it on hover and so never cover the tag */
.file-side { display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex: none; min-width: 96px; height: 24px; padding: 0 8px 0 4px; border: 0; background: none; color: var(--fg); cursor: pointer; }
.also { position: relative; display: flex; flex: none; max-width: 42%; }
.also-tag { max-width: 100%; border: 0; cursor: pointer; background: color-mix(in srgb, var(--warning) 22%, transparent); }
.also-tag:hover, .also-tag[aria-expanded="true"] { background: color-mix(in srgb, var(--warning) 36%, transparent); }
.also .menu { min-width: 160px; max-width: 240px; }
.diff-slot { padding: 2px 4px 8px 18px; }
/* a stash has no status letter for its actions to leave free */
.file-row.stash .row-actions { right: 2px; }
.row-note { display: flex; width: 100%; margin: 0; padding: 0 8px 3px 38px; border: 0; background: none; cursor: pointer; }
.row-note .tag { color: var(--muted-fg); }
.mostly { display: flex; align-self: flex-start; max-width: 100%; margin: 0; padding: 0 8px 2px 18px; border: 0; background: none; cursor: pointer; text-align: left; font-size: 10px; color: var(--muted-fg); }
.mostly:hover { color: var(--fg); text-decoration: underline; }
.branch-detail .mostly { padding-left: 6px; }
.commit-row { display: flex; align-items: center; gap: 6px; width: 100%; height: 26px; padding: 0 8px 0 4px; border: 0; border-radius: 4px; background: none; cursor: pointer; text-align: left; color: var(--fg); }
.commit-row:hover { background: var(--muted); }
.empty-state { padding: 18px 12px; }
.empty-title { font-size: 13px; font-weight: 500; margin-bottom: 2px; }
.split { position: relative; display: flex; gap: 1px; }
.split > .btn.primary:first-child { border-top-right-radius: 0; border-bottom-right-radius: 0; height: 28px; font-size: 12px; }
.split-menu { width: 28px; height: 28px !important; padding: 0 !important; border-top-left-radius: 0 !important; border-bottom-left-radius: 0 !important; }
.menu { position: absolute; top: calc(100% + 4px); z-index: 5; min-width: 220px; max-width: 100%; padding: 4px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); box-shadow: 0 8px 24px rgb(0 0 0 / .35); display: flex; flex-direction: column; }
.menu.right { right: 0; }
.menu.left { left: 0; }
.menu-item { display: flex; align-items: center; gap: 8px; width: 100%; height: 26px; padding: 0 8px; border: 0; border-radius: 4px; background: none; cursor: pointer; text-align: left; font-size: 12px; color: var(--fg); }
.menu-item:hover:not(:disabled), .menu-item:focus-visible { background: var(--muted); outline: none; }
.menu-item:disabled { opacity: .45; cursor: default; }
.menu-item .hidden { visibility: hidden; }
.menu-gap { width: 14px; flex: none; }
.menu-sep { height: 1px; margin: 4px 2px; background: var(--border); }
.agent-here { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--muted-fg); }
.agent-here .btn { flex: none; color: var(--fg); }
.pick-row { display: flex; align-items: center; }
.pick-row .list-row { flex: 1; min-width: 0; }
.agent-btn { margin-right: 2px; }
.agent-btn.tone-success { color: var(--success); }
.agent-btn.tone-warning { color: var(--warning); }
.drawer.ask { margin: 2px 0 6px; }
.drawer.ask textarea { min-height: 84px; }
.ask-note { margin: 0; padding: 2px 6px 6px; }
/* merged branches that still have a worktree */
.merged-line { display: flex; align-items: flex-start; gap: 4px; width: 100%; margin: 0; padding: 2px 6px; border: 0; border-radius: 4px; background: none; cursor: pointer; text-align: left; font-size: 10px; color: var(--muted-fg); }
.merged-line:hover { background: var(--muted); color: var(--fg); }
.merged-line .icon { margin-top: 1px; }
.merged-row { display: flex; align-items: center; gap: 6px; min-height: 28px; padding: 2px 6px 2px 18px; }
.merged-row .btn { flex: none; }
.removal { display: flex; flex-direction: column; gap: 6px; margin: 2px 6px 6px; overflow-wrap: anywhere; }
.removal ul { margin: 0; padding-left: 16px; }
.removal-note { margin: 0; padding: 2px 6px 6px 18px; }
/* creating a pull request: where it goes first, then its words and its files */
.pull-slot:not(:empty) { margin-top: 8px; }
.pull-form .status-foot { border-top: 1px solid var(--border); }
.pull-way { display: grid; grid-template-columns: max-content minmax(0, 1fr); align-items: center; gap: 6px 8px; font-size: 11px; }
.pull-files { max-height: 196px; overflow-y: auto; margin: 0 -10px; }
.pull-files .file-main { padding-left: 10px; cursor: default; }
/* finding a file in a long list */
.filter-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.filter-field { position: relative; display: flex; flex: 1; min-width: 0; }
.filter-field > .icon { position: absolute; left: 8px; top: 6px; pointer-events: none; }
.filter-field input { padding: 0 28px 0 27px; }
.filter-field .icon-btn { position: absolute; right: 1px; top: 1px; width: 22px; height: 22px; }
.filter-bar > [role="status"] { flex: 1 1 100%; }
.icon-btn.on { background: var(--muted); color: var(--fg); }
.file-age { flex: none; font-size: 10px; color: var(--muted-fg); white-space: nowrap; }
/* the other branches */
/* as wide as its words: in a longer language the buttons go to the next line instead of over it */
.merge-bar label { white-space: nowrap; min-width: max-content; }
.merge-bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 2px 6px; }
.branch-row { display: flex; align-items: center; gap: 2px; padding-left: 6px; border-radius: 4px; }
.branch-row:hover { background: var(--muted); }
.branch-row .pick { flex: none; margin: 0 2px; }
.branch-main { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; min-height: 26px; padding: 2px 8px 2px 2px; border: 0; background: none; text-align: left; cursor: pointer; color: var(--fg); width: 100%; }
.branch-side { display: flex; align-items: center; gap: 6px; flex: none; font-size: 10px; color: var(--muted-fg); }
.branch-side .ab { font-variant-numeric: tabular-nums; }
.branch-detail { padding: 2px 0 6px 28px; display: flex; flex-direction: column; }
.sub-head { display: flex; align-items: center; gap: 6px; padding: 6px 6px 2px; font-size: 10px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--muted-fg); }
.merge-preview { margin: 0 6px; }
.merge-preview .status-body { padding: 2px 4px; }
.sync-preview .status-head { align-items: flex-start; padding: 6px 4px 6px 8px; }
.sync-preview .status-head > .icon { margin-top: 2px; }
/* a long list scrolls in place, so Combine stays in reach */
.sync-preview .status-body { padding: 2px 0; max-height: 264px; overflow-y: auto; }
.sync-preview .file-main { padding-left: 8px; }
.sync-preview .diff-slot { padding-left: 8px; }

/* image viewer */
.lightbox { position: fixed; inset: 0; background: var(--surface); display: flex; flex-direction: column; z-index: 10; padding: 8px; gap: 8px; }
.lightbox-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; }
.zoom-controls { gap: 2px; }
.zoom-level { width: 48px; padding: 0; font-variant-numeric: tabular-nums; }
.lightbox-stage { flex: 1; min-height: 0; overflow: auto; display: flex; position: relative; }
.lightbox-stage > p { margin: auto; }
.lightbox-failed { margin: auto; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.lightbox-stage img { margin: auto; flex: none; max-width: none; cursor: zoom-in; user-select: none; -webkit-user-drag: none; }
.lightbox-stage img.pending { position: absolute; visibility: hidden; }
.lightbox-stage.zoomed img { cursor: grab; }
.lightbox-stage.dragging, .lightbox-stage.dragging img { cursor: grabbing; }
`
