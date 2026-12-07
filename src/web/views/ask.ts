// A question to the agent about changed files, under the row or menu that asked for it: the drafted words
// to read and edit, who gets them and what that agent is doing. Nothing is sent before Send.
import { t } from '../../i18n'
import { html } from '../../vendor/preact.mjs'
import { askedAgent, editAsk, needsAnswer, openAgentOf, sendAsk, setState, useAppState } from '../store'

export function AskDrawer({ askKey, dir }: { askKey: string; dir: string }) {
  const { ask, busy } = useAppState()
  if (ask?.key !== askKey) return null
  const to = askedAgent(ask)
  const waiting = needsAnswer(to)
  const cancel = html`<button class="btn ghost" disabled=${busy !== null} onClick=${() => setState({ ask: null })}>
    ${t('common.cancel')}
  </button>`
  if (ask.recipients === null) return html`<p class="xs muted ask-note">${t('ask.looking')}</p>`
  if (ask.recipients.length === 0)
    return html`<div class="drawer ask" role="status">
      <span class="xs">${ask.error ?? t('ask.noAgent')}</span>
      <div class="row">${cancel}</div>
    </div>`
  return html`<div class="drawer ask">
    ${ask.error ? html`<p class="notice danger" role="alert">${ask.error}</p>` : null}
    <select
      aria-label=${t('pr.sendTo')}
      value=${ask.to ?? ''}
      onChange=${(event: Event) => editAsk({ to: (event.target as HTMLSelectElement).value })}
    >
      ${ask.recipients.map((each) => html`<option value=${each.terminalId}>${each.label}</option>`)}
    </select>
    ${
      waiting
        ? html`<p class="notice warning row wrap">
            <span class="grow">${t('ask.waiting')}</span>
            <button class="btn sm outline" onClick=${() => void openAgentOf(dir)}>${t('pr.openAgent')}</button>
          </p>`
        : to?.state === 'working'
          ? html`<p class="notice warning">${t('ask.working')}</p>`
          : null
    }
    <textarea
      rows="5"
      aria-label=${t('pr.message')}
      value=${ask.text}
      onInput=${(event: Event) => editAsk({ text: (event.target as HTMLTextAreaElement).value })}
    ></textarea>
    <div class="row">
      <button
        class="btn primary"
        disabled=${!to || waiting || !ask.text.trim() || busy !== null}
        onClick=${() => void sendAsk()}
      >
        ${t('pr.sendToAgent')}
      </button>
      ${cancel}
    </div>
  </div>`
}
