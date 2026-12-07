// A repository's pull requests or issues in Orca's list style, the kind picked on top as GitHub's
// repository tabs do, then Open and Closed. With no repository to show, what involves you everywhere.
import type { Inbox, InboxItem, InboxSection, LinkedItem } from '../../protocol'
import { parts, t } from '../../i18n'
import { describeLinked, describeRow, rowStateOf } from '../../ui/format'
import { html, useState } from '../../vendor/preact.mjs'
import { Icon, type IconName } from '../icon'
import { issueIcon, prIcon, QuestionTag } from './pull-request'
import { BotPulls, BotTag, RepoChips } from './bot'
import { CreatePull } from './create-pull'
import {
  askedKeys,
  changeCount,
  currentRepo,
  getState,
  loadList,
  openExternal,
  setListKind,
  setListState,
  showChanges,
  showIssue,
  showList,
  showPullRequest,
  showsList,
  showWorkspace,
  mentionedKeys,
  shownMentions,
  shownPulls,
  useAppState,
  workspacePullRequest
} from '../store'

function iconOf(item: InboxItem): { name: IconName; tone: string } {
  if (item.kind === 'issue') return issueIcon(item)
  if (item.state === 'MERGED') return { name: 'gitMerge', tone: 'done' }
  if (item.state === 'CLOSED') return { name: 'gitPullRequestClosed', tone: 'danger' }
  if (item.isDraft) return { name: 'gitPullRequestDraft', tone: 'neutral' }
  return { name: 'gitPullRequest', tone: 'success' }
}

const CHECKS_MARK = {
  failure: { icon: 'circleX', tone: 'tone-danger', label: 'list.checksFailing' },
  pending: { icon: 'loaderCircle', tone: 'tone-warning spin', label: 'list.checksRunning' },
  success: { icon: 'circleCheck', tone: 'tone-success', label: 'list.checksPassing' }
} as const

/** Checks show at the end of the row, where Orca puts a row's status, named for those who cannot see the colour. */
function ChecksMark({ item }: { item: InboxItem }) {
  if (item.kind !== 'pr' || item.state !== 'OPEN' || item.checks === 'none') return null
  const mark = CHECKS_MARK[item.checks]
  const label = t(mark.label)
  return html`<span class="mark" role="img" title=${label} aria-label=${label}
    ><${Icon} name=${mark.icon} size=${14} class=${mark.tone}
  /></span>`
}

function open(item: Pick<LinkedItem, 'kind' | 'repo' | 'number'>): void {
  if (item.kind === 'pr') showPullRequest(item.repo, item.number)
  else showIssue(item.repo, item.number)
}

/** Marks a row an agent of the focused workspace named, where it already stands in the list. */
function AgentTag() {
  return html`<span class="tag" title=${t('list.mentionedTitle')}
    ><${Icon} name="bot" size=${12} />${t('list.mentioned')}</span
  >`
}

function Rows({ items, showRepo, current }: { items: InboxItem[]; showRepo: boolean; current?: string | null }) {
  const now = Date.now()
  const mentioned = mentionedKeys()
  const asked = askedKeys()
  return html`<div class="list">
    ${items.map((item) => {
      const icon = iconOf(item)
      const key = `${item.repo}#${item.number}`
      const isCurrent = key === current
      const question = asked.get(key.toLowerCase())
      return html`<button
        class=${`list-row${isCurrent ? ' current' : ''}${question ? ' asked' : ''}`}
        key=${key}
        title=${item.title}
        aria-current=${isCurrent ? 'true' : undefined}
        onClick=${() => (isCurrent ? showWorkspace() : open(item))}
      >
        <${Icon} name=${icon.name} size=${16} class=${`tone-${icon.tone}`} />
        <span class="body">
          <span class="primary">${item.title}</span>
          <span class="secondary">${describeRow(item, showRepo, now)}</span>
        </span>
        <span class="side"
          >${isCurrent ? html`<span class="tag">${t('common.thisBranch')}</span>` : null}${question ? html`<${QuestionTag} question=${question} />` : mentioned.has(key.toLowerCase()) ? html`<${AgentTag} />` : html`<${BotTag} item=${item} />`}<${ChecksMark}
            item=${item}
        /></span>
      </button>`
    })}
  </div>`
}

function Section({ title, section, empty }: { title: string; section: InboxSection; empty: string }) {
  return html`<section class="stack" style="gap:4px">
    <div class="section-head">
      <h2 class="section-label">${title}</h2>
      ${section.total ? html`<span class="pill">${section.total}</span>` : null}
    </div>
    ${section.items.length === 0 ? html`<p class="xs muted" style="margin:0">${empty}</p>` : html`<${Rows} items=${section.items} showRepo=${true} />`}
    ${
      section.total > section.items.length
        ? html`<div>
            <button class="btn ghost sm" onClick=${() => openExternal(section.viewAllUrl)}>
              ${t('common.viewAllOnGitHub', section.total)}
            </button>
          </div>`
        : null
    }
  </section>`
}

const MENTIONED_SHOWN = 8

/**
 * What the focused workspace's agents named that no section below can show: merged or closed, or
 * not involving you, as most of what a bot works on. A named row the sections hold is tagged there.
 */
function Mentioned({ inbox }: { inbox: Inbox | null }) {
  const [all, setAll] = useState(false)
  const keyOf = (item: { repo: string; number: number }) => `${item.repo}#${item.number}`.toLowerCase()
  const listed = new Set((inbox ? [inbox.review, inbox.mine, inbox.issues] : []).flatMap((s) => s.items).map(keyOf))
  const named = shownMentions().filter((mention) => !listed.has(keyOf(mention)))
  if (named.length === 0) return null
  // what is still open leads: the rest is already settled
  const items = [...named.filter((item) => item.state === 'OPEN'), ...named.filter((item) => item.state !== 'OPEN')]
  const asked = askedKeys()
  return html`<section class="stack" style="gap:4px">
    <div class="section-head">
      <h2 class="section-label">${t('list.mentionedHere')}</h2>
      <span class="pill">${items.length}</span>
    </div>
    <div class="list">
      ${(all ? items : items.slice(0, MENTIONED_SHOWN)).map((item) => {
        const icon = item.kind === 'issue' ? issueIcon(item) : prIcon(item)
        const question = asked.get(keyOf(item))
        return html`<button
          class=${`list-row${question ? ' asked' : ''}`}
          key=${keyOf(item)}
          title=${item.title}
          onClick=${() => open(item)}
        >
          <${Icon} name=${icon.name} size=${16} class=${`tone-${icon.tone}`} />
          <span class="body">
            <span class="primary">${item.title}</span>
            <span class="secondary">${describeLinked(item)}</span>
          </span>
          ${question ? html`<span class="side"><${QuestionTag} question=${question} /></span>` : null}
        </button>`
      })}
    </div>
    ${
      // the button stays where it was pressed, so the keyboard keeps its place in the list
      items.length > MENTIONED_SHOWN
        ? html`<div>
            <button class="btn ghost sm" aria-expanded=${all} onClick=${() => setAll(!all)}>
              ${all ? t('list.showFewer') : t('list.showAll', items.length)}
            </button>
          </div>`
        : null
    }
  </section>`
}

function Dashboard() {
  const { inbox, listError, listKind } = useAppState()
  // what the agents named is known before GitHub answers: it shows at once, and through a failed load
  if (!inbox) {
    return html`<div class="stack" style="gap:16px">
      <${Mentioned} inbox=${null} />
      ${listError ? null : html`<p class="empty">${t('list.loadingYours')}</p>`}
    </div>`
  }
  const issues = html`<${Section} title=${t('list.yourIssues')} section=${inbox.issues} empty=${t('list.noIssues')} />`
  // everything that involves you shows on both tabs, led by what the tab names
  return html`<div class="stack" style="gap:16px">
    <${Mentioned} inbox=${inbox} />
    ${listKind === 'issue' ? issues : null}
    <${Section} title=${t('list.reviewRequests')} section=${inbox.review} empty=${t('list.noReviews')} />
    <${Section} title=${t('list.yourPulls')} section=${inbox.mine} empty=${t('list.noPulls')} />
    ${listKind === 'issue' ? null : issues}
  </div>`
}

/** The focused worktree's PR stays one press away: pinned at the head of the rows when they leave it out. */
function ThisBranch() {
  const { pr } = useAppState()
  const own = workspacePullRequest()
  if (!own) return null
  if (shownPulls()?.items.some((each) => each.repo === own.repo && each.number === own.number)) return null
  const loaded = pr && pr.repo === own.repo && pr.number === own.number ? pr : null
  const icon = loaded ? prIcon(loaded) : { name: 'gitPullRequest' as const, tone: 'neutral' }
  const question = askedKeys().get(`${own.repo}#${own.number}`.toLowerCase())
  return html`<div class="list pin">
    <button class=${`list-row current${question ? ' asked' : ''}`} aria-current="true" onClick=${showWorkspace}>
      <${Icon} name=${icon.name} size=${16} class=${`tone-${icon.tone}`} />
      <span class="body">
        <span class="primary">${loaded?.title ?? t('list.pullRequestNumber', own.number)}</span>
        <span class="secondary">${parts([`#${own.number}`, loaded ? rowStateOf(loaded) : null])}</span>
      </span>
      <span class="side"
        ><span class="tag">${t('common.thisBranch')}</span
        >${question ? html`<${QuestionTag} question=${question} />` : null}</span
      >
    </button>
  </div>`
}

/**
 * On a kind tab: how many of its Open or Closed rows a question names, then how many an agent
 * only mentioned, so neither is missed from the other tab. Each count means what its row tag means.
 */
function mentionCount(kind: 'pr' | 'issue') {
  const { listState, questions } = getState()
  const repo = currentRepo()?.toLowerCase()
  // only what the selected Open or Closed rows can hold, so the counts match the tags below them
  const fits = (item: LinkedItem) =>
    item.kind === kind && item.repo.toLowerCase() === repo && (item.state === 'OPEN') === (listState === 'open')
  const keyOf = (item: LinkedItem) => `${item.repo}#${item.number}`.toLowerCase()
  const asked = new Set(
    questions
      .flatMap((question) => question.items)
      .filter(fits)
      .map(keyOf)
  )
  const mentioned = shownMentions().filter((mention) => fits(mention) && !asked.has(keyOf(mention))).length
  return html`${
    asked.size > 0
      ? html`<span class="tag asked" title=${t('list.askedCount', asked.size)}
          ><${Icon} name="messageCircleQuestion" size=${12} />${asked.size}</span
        >`
      : null
  }${
    mentioned > 0
      ? html`<span class="tag" title=${t('list.mentionedCount', mentioned)}
          ><${Icon} name="bot" size=${12} />${mentioned}</span
        >`
      : null
  }`
}

/**
 * Pull requests and issues, as GitHub's repository tabs, then the focused workspace's uncommitted
 * changes, as Orca's Source Control: one row of tabs leads to each. The app draws it once, above
 * whatever is on screen: a view that loads, fails or knows no repository never takes it away.
 */
export function KindTabs() {
  const { workspace, view, listKind } = useAppState()
  const onList = showsList()
  const active = onList ? listKind : view.kind === 'changes' || view.kind === 'issue' ? view.kind : 'pr'
  // the tabs stay in reach far down a page: the next one starts at its top
  const go = (show: () => void) => () => {
    show()
    scrollTo(0, 0)
  }
  const repo = currentRepo()
  const count = changeCount()
  // Changes comes first, as the tab used every day; the repository's pull requests and issues follow
  return html`<div class="tabbar">
    <div class="tabs" role="group" aria-label=${repo ? t('list.whatToShowFor', repo) : t('list.whatToShow')}>
      ${
        workspace
          ? html`<button
              aria-pressed=${active === 'changes'}
              class=${active === 'changes' ? 'tab active' : 'tab'}
              title=${t('common.changes')}
              onClick=${go(showChanges)}
            >
              <${Icon} name="fileDiff" size=${14} /><span class="truncate">${t('common.changes')}</span
              >${count > 0 ? html`<span class="tag">${count}</span>` : null}
            </button>`
          : null
      }
      ${(
        [
          ['pr', t('common.pullRequests'), 'gitPullRequest'],
          ['issue', t('common.issues'), 'circleDot']
        ] as const
      ).map(
        ([value, label, icon]) =>
          html`<button
            aria-pressed=${active === value}
            class=${active === value ? 'tab active' : 'tab'}
            title=${label}
            onClick=${go(() => (onList ? setListKind(value) : showList(value)))}
          >
            <${Icon} name=${icon} size=${14} /><span class="truncate">${label}</span
            >${repo ? mentionCount(value) : null}
          </button>`
      )}
    </div>
  </div>`
}

function Repository({ repo }: { repo: string }) {
  const { listState, listKind, listError } = useAppState()
  // only this repository's rows, from the cache while they refetch
  const data = shownPulls()
  const total = data ? (listState === 'open' ? data.open : data.closed) : 0
  const own = workspacePullRequest()
  return html`<div class="stack">
    <div class="state-tabs" role="group" aria-label=${t('list.openOrClosed', listKind)}>
      ${(['open', 'closed'] as const).map(
        (value) =>
          html`<button aria-pressed=${listState === value} onClick=${() => setListState(value)}>
            <${Icon} name=${value === 'open' ? 'circleDot' : 'check'} size=${14} />
            ${
              data
                ? t('list.stateCount', value, value === 'open' ? data.open : data.closed, listKind)
                : value === 'open'
                  ? t('state.open')
                  : t('state.closed')
            }
          </button>`
      )}
    </div>
    ${listKind === 'pr' ? html`<${ThisBranch} /><${CreatePull} />` : null}
    ${
      !data
        ? listError
          ? null
          : html`<p class="empty">${t('list.loadingKind', listKind)}</p>`
        : data.items.length === 0
          ? html`<p class="empty">${t('list.empty', listState, listKind)}</p>`
          : html`<${Rows}
              items=${data.items}
              showRepo=${false}
              current=${listKind === 'pr' && own ? `${own.repo}#${own.number}` : null}
            />`
    }
    ${
      data && total > data.items.length
        ? html`<div>
            <button class="btn ghost sm" onClick=${() => openExternal(data.viewAllUrl)}>
              ${t('common.viewAllOnGitHub', total)}
            </button>
          </div>`
        : null
    }
  </div>`
}

/** The list, reached from a PR's back button or shown when the branch has no PR. */
export function ListView({ reason }: { reason?: string }) {
  const { listError, listLoading, workspace } = useAppState()
  const repo = currentRepo()
  // with a workspace the header's pickers stand above, with the list's refresh
  return html`<div>
    ${
      workspace
        ? null
        : html`<div class="topbar">
            <span class="row grow" style="padding-left:6px">
              <${Icon} name="gitPullRequest" size=${14} class="muted" />
              <span class="xs truncate">${repo ?? 'GitHub'}</span>
            </span>
            <button
              class="icon-btn"
              title=${t('common.refresh')}
              aria-label=${t('common.refresh')}
              disabled=${listLoading}
              onClick=${() => loadList(true)}
            >
              <${Icon} name="refreshCw" class=${listLoading ? 'spin' : ''} />
            </button>
          </div>`
    }
    ${reason ? html`<p class="xs muted" style="margin:0 0 4px">${reason}</p>` : null}
    <div class="stack" style="padding-top:4px">
      ${listError ? html`<p class="notice danger">${t('common.couldNotReachGitHub', listError)}</p>` : null}
      <${BotPulls} />
      <${RepoChips} />
      ${repo ? html`<${Repository} repo=${repo} />` : html`<${Dashboard} />`}
    </div>
  </div>`
}
