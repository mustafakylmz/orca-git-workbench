// A bot's context: which bot the focused workspace belongs to (its home, where all its chats run,
// or a worker's worktree), the pull requests its work and items link, and its repositories.
import type { BotContext, BotPull } from '../../protocol'
import { t } from '../../i18n'
import { describeLinked } from '../../ui/format'
import { html, useState } from '../../vendor/preact.mjs'
import { Icon } from '../icon'
import { prIcon } from './pull-request'
import { botPullOf, botRepos, currentRepo, pickRepo, showPullRequest, useAppState } from '../store'

/** What the line under the panel's top says about the bot. */
export function botLineText(bot: BotContext): string {
  if (bot.role === 'worker' && bot.worker) {
    return bot.worker.chat
      ? t('bot.workerFrom', bot.bot.name, bot.worker.chat, t('bot.state', bot.worker.state))
      : t('bot.worker', bot.bot.name, t('bot.state', bot.worker.state))
  }
  if (bot.chat) return t('bot.homeChat', bot.bot.name, bot.chat.home ? t('bot.homeChatName') : bot.chat.title)
  return bot.chatFocus ? t('bot.home', bot.bot.name) : t('bot.homeAllChats', bot.bot.name)
}

/** Names the bot the focused workspace belongs to, above every view. */
export function BotLine() {
  const { bot } = useAppState()
  if (!bot) return null
  const text = botLineText(bot)
  return html`<p class="bot-line xs muted" title=${bot.chatFocus ? text : `${text}\n${t('bot.noChatFocus')}`}>
    <${Icon} name="bot" size=${12} /><span class="truncate">${text}</span>
  </p>`
}

/** Marks a row of a list that the bot's work or items link. */
export function BotTag({ item }: { item: { repo: string; number: number } }) {
  const { bot } = useAppState()
  const pull = bot ? botPullOf(item) : null
  if (!bot || !pull) return null
  return html`<span class="tag" title=${t('bot.tagTitle', bot.bot.name, pull.via)}
    ><${Icon} name="bot" size=${12} />${pull.thisChat ? t('bot.thisChat') : bot.bot.name}</span
  >`
}

function describePull(pull: BotPull): string {
  return [describeLinked(pull), pull.via, pull.chat, pull.server ? t('bot.onServer', pull.server) : null]
    .filter(Boolean)
    .join(' · ')
}

const SHOWN = 6

/** The pull requests the bot's work and items link, on any repository, the focused chat's first. */
export function BotPulls() {
  const { bot } = useAppState()
  const [all, setAll] = useState(false)
  if (!bot || bot.pulls.length === 0) return null
  const pulls = all ? bot.pulls : bot.pulls.slice(0, SHOWN)
  return html`<section class="stack" style="gap:4px">
    <div class="section-head">
      <h2 class="section-label">${t('bot.pulls', bot.bot.name)}</h2>
      <span class="pill">${bot.pulls.length}</span>
    </div>
    <div class="list">
      ${pulls.map((pull) => {
        const icon = prIcon(pull)
        return html`<button
          class="list-row"
          key=${`${pull.repo}#${pull.number}`}
          title=${pull.title}
          onClick=${() => showPullRequest(pull.repo, pull.number)}
        >
          <${Icon} name=${icon.name} size=${16} class=${`tone-${icon.tone}`} />
          <span class="body">
            <span class="primary">${pull.title}</span>
            <span class="secondary">${describePull(pull)}</span>
          </span>
          ${
            pull.thisChat
              ? html`<span class="side"
                  ><span class="tag"><${Icon} name="bot" size=${12} />${t('bot.thisChat')}</span></span
                >`
              : null
          }
        </button>`
      })}
    </div>
    ${
      bot.pulls.length > SHOWN
        ? html`<div>
            <button class="btn ghost sm" aria-expanded=${all} onClick=${() => setAll(!all)}>
              ${all ? t('list.showFewer') : t('list.showAll', bot.pulls.length)}
            </button>
          </div>`
        : null
    }
  </section>`
}

/** A bot with more than one repository lists any of them: its projects', then its pull requests'. */
export function RepoChips() {
  const { bot } = useAppState()
  const repos = botRepos(bot)
  if (repos.length < 2) return null
  const current = currentRepo()?.toLowerCase()
  return html`<div class="state-tabs repo-chips" role="group" aria-label=${t('bot.repos')}>
    ${repos.map(
      (repo) =>
        html`<button aria-pressed=${repo.toLowerCase() === current} title=${repo} onClick=${() => pickRepo(repo)}>
          ${repo.split('/')[1] ?? repo}
        </button>`
    )}
  </div>`
}
