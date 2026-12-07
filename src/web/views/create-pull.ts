// Creating a pull request from a pushed branch that has none: a button, then a form that shows which
// repository and branch it goes to and every file it will hold by name. GitHub gets it only when the
// form is confirmed; nothing is ever pushed for it.
import type { PullTarget } from '../../protocol'
import { t } from '../../i18n'
import { html } from '../../vendor/preact.mjs'
import { Icon } from '../icon'
import { closePull, createPull, editPull, planPull, showPullRequest, useAppState } from '../store'
import { FileRow } from './scm'

/** GitHub lists no more files than this for a comparison: at this many there may be others. */
const LISTED_FILES = 300

const value = (event: Event) => (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value

/** A fork's two places to go, each named for what it is. */
const targetLabel = ({ repo, kind }: PullTarget) =>
  kind === 'only' ? repo : t(kind === 'fork' ? 'pull.yourFork' : 'pull.original', repo)

function Form() {
  const { pullForm: form, busy } = useAppState()
  if (!form) return null
  const { plan, error } = form
  const target = plan?.targets.find((each) => each.repo === plan.target)
  const creating = busy === t('busy.creatingPull')
  return html`<section class="status pull-form" aria-label=${t('pull.create')}>
    <div class="status-head">
      <${Icon} name="gitPullRequest" size=${14} />
      <span class="grow" style="font-weight:600">${t('pull.create')}</span>
      <button class="icon-btn" title=${t('common.close')} aria-label=${t('common.close')} onClick=${closePull}>
        <${Icon} name="x" size=${14} />
      </button>
    </div>
    <div class="status-foot">
      ${error ? html`<p class="notice danger" role="alert" style="margin:0">${error}</p>` : null}
      ${
        !plan || !target
          ? error
            ? null
            : html`<p class="xs muted" style="margin:0" role="status">${t('pull.reading')}</p>`
          : html`<div class="pull-way">
                <span class="muted">${t('pull.repository')}</span>
                ${
                  plan.targets.length > 1
                    ? html`<select
                        aria-label=${t('pull.repository')}
                        value=${plan.target}
                        disabled=${busy !== null}
                        onChange=${(event: Event) => void planPull({ target: value(event) })}
                      >
                        ${plan.targets.map((each) => html`<option value=${each.repo}>${targetLabel(each)}</option>`)}
                      </select>`
                    : html`<strong class="truncate" title=${plan.target}>${plan.target}</strong>`
                }
                <span class="muted">${t('pull.into')}</span>
                <select
                  aria-label=${t('pull.into')}
                  value=${plan.base}
                  disabled=${busy !== null}
                  onChange=${(event: Event) => void planPull({ target: plan.target, base: value(event) })}
                >
                  ${target.branches.map((each) => html`<option value=${each}>${each}</option>`)}
                </select>
                <span class="muted">${t('pull.from')}</span>
                <span class="truncate" title=${plan.head}>${plan.head}</span>
              </div>
              ${target.kind === 'original' ? html`<p class="notice warning" style="margin:0">${t('pull.toOriginal', plan.target)}</p>` : null}
              ${
                plan.existing !== null
                  ? html`<div class="notice warning row wrap">
                      <span class="grow">${plan.blocked}</span>
                      <button
                        class="btn sm outline"
                        onClick=${() => {
                          closePull()
                          showPullRequest(plan.target, plan.existing!)
                        }}
                      >
                        ${t('pull.show')}
                      </button>
                    </div>`
                  : plan.blocked
                    ? html`<p class="notice warning" style="margin:0">${plan.blocked}</p>`
                    : html`<input
                          aria-label=${t('pull.title')}
                          placeholder=${t('pull.title')}
                          value=${form.title}
                          maxlength="256"
                          onInput=${(event: Event) => editPull({ title: value(event) })}
                        />
                        <textarea
                          rows="4"
                          aria-label=${t('pull.description')}
                          placeholder=${t('pull.description')}
                          value=${form.body}
                          onInput=${(event: Event) => editPull({ body: value(event) })}
                        ></textarea>
                        <label class="row xs" title=${t('pull.draftTitle')}>
                          <input
                            type="checkbox"
                            checked=${form.draft}
                            onChange=${(event: Event) => editPull({ draft: (event.target as HTMLInputElement).checked })}
                          />
                          ${t('pull.draft')}
                        </label>
                        ${plan.unpushed > 0 ? html`<p class="notice warning" style="margin:0">${t('pull.unpushed', plan.unpushed)}</p>` : null}
                        <div>
                          <p class="xs" style="margin:0 0 2px">${t('pull.holds', plan.commits, plan.fileCount)}</p>
                          <div class="files pull-files">
                            ${plan.files.map((file) => html`<${FileRow} key=${file.path} ...${file} still=${true} />`)}
                          </div>
                          ${plan.fileCount >= LISTED_FILES ? html`<p class="xxs muted" style="margin:0">${t('commits.filesCut')}</p>` : null}
                        </div>
                        <div class="row wrap">
                          <button
                            class="btn merge"
                            disabled=${busy !== null || !form.title.trim()}
                            onClick=${() => void createPull()}
                          >
                            <${Icon} name="gitPullRequest" size=${14} />${
                              creating
                                ? t('pull.creating')
                                : t(form.draft ? 'pull.confirmDraft' : 'pull.confirm', plan.target)
                            }
                          </button>
                          <button class="btn ghost" disabled=${busy !== null} onClick=${closePull}>
                            ${t('common.cancel')}
                          </button>
                        </div>
                        <p class="xxs muted" style="margin:0">${t('pull.safety')}</p>`
              }`
      }
    </div>
  </section>`
}

/** The button while the branch has no pull request, and the form once it is pressed. */
export function CreatePull() {
  const { pullOffer, pullForm, busy } = useAppState()
  if (pullForm) return html`<${Form} />`
  if (!pullOffer?.offer) return null
  return html`<div>
    <button
      class="btn outline"
      title=${t('pull.createTitle')}
      disabled=${busy !== null}
      onClick=${() => void planPull()}
    >
      <${Icon} name="gitPullRequest" size=${14} />${t('pull.create')}
    </button>
  </div>`
}
