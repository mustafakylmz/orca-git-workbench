// What Sync shows when the branch and its upstream both have new commits: the upstream's files by
// name, then one click to combine them with yours on this computer. Files both sides changed in the
// same place are named instead, with what to do about them. Pushing stays a click of its own.
import type { WorkingTree } from '../../protocol'
import { t } from '../../i18n'
import { html } from '../../vendor/preact.mjs'
import { Icon } from '../icon'
import { cancelSync, confirmSync, useAppState } from '../store'
import { DiffFile } from './branches'

export function SyncPreview({ tree }: { tree: WorkingTree }) {
  const { syncPlan: plan, busy } = useAppState()
  if (!plan || plan.base !== tree.branch) return null
  // a conflicting file opens what the upstream changed in it, like any other
  const files = plan.conflict
    ? plan.conflicts.map((path) => ({ ...plan.files.find((file) => file.path === path), path, status: 'U' }))
    : plan.files
  const title = plan.conflict
    ? plan.conflicts.length > 0
      ? t('sync.conflictTitle', plan.upstream, plan.conflicts.length)
      : t('sync.conflictNoFiles', plan.upstream)
    : t('sync.title', plan.upstream, plan.theirs, plan.fileCount, plan.mine)
  return html`<div class="status sync-preview" role="region" aria-label=${title}>
    <div class="status-head">
      <${Icon}
        name=${plan.conflict ? 'circleAlert' : 'gitMerge'}
        size=${14}
        class=${plan.conflict ? 'tone-danger' : ''}
      />
      <span class="grow" style="font-weight:600">${title}</span>
      <button class="icon-btn" title=${t('common.close')} aria-label=${t('common.close')} onClick=${cancelSync}>
        <${Icon} name="x" size=${14} />
      </button>
    </div>
    ${
      files.length > 0
        ? html`<div class="status-body files">
            ${files.map(
              (file) =>
                html`<${DiffFile}
                  key=${file.path}
                  source=${{ kind: 'upstream', tip: plan.tip, path: file.path }}
                  file=${file}
                />`
            )}
            ${
              !plan.conflict && plan.fileCount > plan.files.length
                ? html`<p class="xxs muted" style="margin:0;padding:2px 8px">${t('commits.filesCut')}</p>`
                : null
            }
          </div>`
        : null
    }
    <div class="status-foot">
      ${
        plan.conflict
          ? html`<p class="xs" style="margin:0">${t('sync.conflictNext', plan.upstream, plan.base)}</p>`
          : html`${plan.blocked ? html`<p class="notice danger" style="margin:0">${plan.blocked}</p>` : null}
              <div class="row wrap">
                <button
                  class="btn merge"
                  disabled=${busy !== null || plan.blocked !== null}
                  onClick=${() => void confirmSync()}
                >
                  <${Icon} name="gitMerge" size=${14} />${
                    busy === t('busy.mergingBranches') ? t('sync.combining') : t('sync.combine')
                  }
                </button>
                <button class="btn ghost" disabled=${busy !== null} onClick=${cancelSync}>${t('common.cancel')}</button>
              </div>
              <p class="xxs muted" style="margin:0">${t('sync.safety', plan.base)}</p>`
      }
    </div>
  </div>`
}
