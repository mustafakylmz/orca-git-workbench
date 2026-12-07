// The other branches and worktrees of the repository, seen from the branch the shown folder is on
// (main, usually): what each has committed that the base lacks, what its worktree has not committed,
// and merging the picked ones, or all of them, after a preview that finds the conflicts first.
import type {
  BranchDetail,
  BranchOverview,
  BranchSummary,
  MergedWorktree,
  MergePlan,
  MergeStep,
  WorkingChange
} from '../../protocol'
import { names, t } from '../../i18n'
import { ago, totals } from '../../ui/format'
import { html, useState } from '../../vendor/preact.mjs'
import { Icon } from '../icon'
import {
  agentAt,
  askRemoval,
  branchShowsFiles,
  cancelMerge,
  closeRemoval,
  commitShowsFiles,
  confirmMerge,
  confirmRemoval,
  diffKey,
  type DiffSource,
  loadBranches,
  previewMerge,
  selectBranch,
  showDiff,
  toggleBranch,
  toggleDiff,
  useAppState
} from '../store'
import { AgentButton, agentWord, CommitItem, Counts, DiffBlock, FileRow, Mostly, SectionHead, Size } from './scm'

/** Who a branch's worktree belongs to: the bot, its worker's workspace and what state it is in. */
function ownerLine(branch: BranchSummary): string | null {
  const parts = [
    branch.worktree ? t('branches.inWorktree', branch.worktree.name) : null,
    branch.owner ? t('branches.botWork', branch.owner.bot, branch.owner.worker) : null,
    branch.owner ? t('bot.state', branch.owner.state) : null,
    branch.owner?.chat ?? null
  ]
  return parts.filter(Boolean).join(' · ') || null
}

type FileLine = { path: string; from?: string | null; status: string; added?: number | null; removed?: number | null }

export function DiffFile({ source, file }: { source: DiffSource; file: FileLine }) {
  const { openDiffs } = useAppState()
  const open = openDiffs.includes(diffKey(source))
  return html`<div data-diff=${diffKey(source)}>
    <${FileRow} ...${file} open=${open} onOpen=${() => toggleDiff(source)} />
    ${open ? html`<div class="diff-slot"><${DiffBlock} source=${source} /></div>` : null}
  </div>`
}

/** Opens a file's diff below its row, and scrolls to it: in a long list the row can be far down. */
function revealDiff(source: DiffSource): void {
  showDiff(source)
  requestAnimationFrame(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-diff]')]
    rows.find((row) => row.dataset.diff === diffKey(source))?.scrollIntoView({ block: 'center' })
  })
}

function SubHead({ text, totals: sums }: { text: string; totals?: { added: number; removed: number } | null }) {
  return html`<div class="sub-head">
    <span class="truncate">${text}</span>
    ${sums ? html`<${Counts} added=${sums.added} removed=${sums.removed} />` : null}
  </div>`
}

function Detail({ branch, detail, base }: { branch: BranchSummary; detail: BranchDetail; base: string }) {
  const state = useAppState()
  return html`<div class="branch-detail">
    ${
      detail.commits.length > 0
        ? html`<${SubHead}
              text=${t('branches.commitsNotOn', detail.commitsMore ? `${detail.commits.length}+` : String(detail.commits.length), base)}
              totals=${detail.commits.every((commit) => commitShowsFiles(commit.oid, state)) ? totals(detail.commits) : null}
            />
            <div class="files">
              ${detail.commits.map((commit) => html`<${CommitItem} key=${commit.oid} commit=${commit} />`)}
            </div>`
        : null
    }
    ${
      detail.files.length > 0
        ? html`<${SubHead}
              text=${t('branches.filesAgainst', detail.files.length, base)}
              totals=${totals(detail.files)}
            />
            <${Mostly}
              rows=${detail.files}
              onOpen=${(file: FileLine) => revealDiff({ kind: 'branch', name: branch.name, path: file.path })}
            />
            <div class="files">
              ${detail.files.map(
                (file) =>
                  html`<${DiffFile}
                    key=${file.path}
                    source=${{ kind: 'branch', name: branch.name, path: file.path }}
                    file=${file}
                  />`
              )}
            </div>
            ${detail.filesTruncated ? html`<p class="xxs muted" style="margin:0;padding:2px 6px">${t('commits.filesCut')}</p>` : null}`
        : null
    }
    ${
      detail.uncommitted && detail.uncommitted.length > 0
        ? html`<${SubHead}
              text=${t('branches.uncommittedIn', detail.uncommitted.length, branch.worktree?.name ?? detail.worktree ?? '')}
              totals=${totals(detail.uncommitted)}
            />
            <${Mostly}
              rows=${detail.uncommitted}
              onOpen=${(change: WorkingChange) =>
                revealDiff({ kind: 'worktree', name: branch.name, area: change.area, path: change.path })}
            />
            <p class="xxs muted" style="margin:0 0 2px 6px">${t('branches.uncommittedNote')}</p>
            <div class="files">
              ${detail.uncommitted.map(
                (change) =>
                  html`<${DiffFile}
                    key=${`${change.area}:${change.path}`}
                    source=${{ kind: 'worktree', name: branch.name, area: change.area, path: change.path }}
                    file=${change}
                  />`
              )}
            </div>`
        : null
    }
    ${
      detail.commits.length === 0 && detail.files.length === 0 && !detail.uncommitted?.length
        ? html`<p class="xs muted" style="margin:0;padding:4px 6px">${t('branches.nothing', base)}</p>`
        : null
    }
  </div>`
}

function BranchRow({ branch, base }: { branch: BranchSummary; base: string }) {
  const state = useAppState()
  const { openBranches, branchDetails, selectedBranches, busy, mergePlan } = state
  const open = openBranches.includes(branch.name)
  const detail = branchDetails[branch.name]
  const selected = selectedBranches.includes(branch.name)
  const agent = branch.worktree ? agentAt(branch.worktree.dir, state.changes) : null
  const owner = [agent ? agentWord(agent) : null, ownerLine(branch)].filter(Boolean).join(' · ') || null
  const uncommitted = branch.worktree?.changes ?? 0
  return html`<div class=${`branch${open ? ' open' : ''}`}>
    <div class="branch-row">
      <input
        type="checkbox"
        class="pick"
        checked=${selected}
        disabled=${branch.ahead === 0 || busy !== null || mergePlan === 'loading'}
        title=${branch.ahead === 0 ? t('branches.nothingToMerge', base) : t('branches.pick', branch.name)}
        aria-label=${t('branches.pick', branch.name)}
        onChange=${(event: Event) => selectBranch(branch.name, (event.target as HTMLInputElement).checked)}
      />
      <button class="branch-main" aria-expanded=${open} onClick=${() => toggleBranch(branch.name)}>
        <${Icon} name="chevronRight" size=${12} class=${`chev muted${open ? ' open' : ''}`} />
        <${Icon} name=${branch.owner ? 'bot' : 'gitBranch'} size=${14} class=${branch.owner ? 'tone-done' : 'muted'} />
        <span class="file-text">
          <span class="file-name">${branch.name}</span>
          <span class="file-dir" title=${owner ?? branch.subject}
            >${owner ?? [branch.subject, branch.date ? ago(branch.date) : null].filter(Boolean).join(' · ')}</span
          >
        </span>
        <span class="branch-side">
          ${uncommitted > 0 ? html`<span class="tag tone-warning" title=${t('branches.uncommittedTitle', uncommitted)}>${t('branches.uncommittedShort', uncommitted)}</span>` : null}
          <span class="ab" title=${t('branches.aheadBehindTitle', branch.ahead, branch.behind, base)}
            >${branch.ahead}↑ ${branch.behind}↓</span
          >
          <${Size}
            shown=${branchShowsFiles(branch.name, state)}
            files=${branch.files}
            added=${branch.added}
            removed=${branch.removed}
          />
        </span>
      </button>
      ${branch.worktree ? html`<${AgentButton} dir=${branch.worktree.dir} state=${agent} />` : null}
    </div>
    ${
      open
        ? detail === undefined || detail === 'loading'
          ? html`<p class="xs muted" style="margin:0;padding:4px 6px 4px 44px">${t('branches.reading')}</p>`
          : 'error' in detail
            ? html`<p class="notice danger">${detail.error}</p>`
            : html`<${Detail} branch=${branch} detail=${detail} base=${base} />`
        : null
    }
  </div>`
}

const OUTCOME_ICON = { merge: 'gitMerge', conflict: 'circleAlert', merged: 'check' } as const
const OUTCOME_TONE = { merge: 'tone-success', conflict: 'tone-danger', merged: 'muted' } as const

function StepRow({ step, base }: { step: MergeStep; base: string }) {
  const state = useAppState()
  const [open, setOpen] = useState(false)
  const outcome =
    step.outcome === 'merge'
      ? t('merge.willMerge', step.commitCount, step.files.length)
      : step.outcome === 'conflict'
        ? step.conflicts.length > 0
          ? t('merge.conflicts', names(step.conflicts.slice(0, 3)) + (step.conflicts.length > 3 ? '…' : ''))
          : t('merge.conflictNoFiles', base)
        : t('merge.alreadyIn', base)
  return html`<div>
    <button class="branch-main" aria-expanded=${open} onClick=${() => setOpen(!open)}>
      <${Icon} name="chevronRight" size=${12} class=${`chev muted${open ? ' open' : ''}`} />
      <${Icon} name=${OUTCOME_ICON[step.outcome]} size=${14} class=${OUTCOME_TONE[step.outcome]} />
      <span class="file-text">
        <span class="file-name">${step.branch}</span>
        <span class=${`file-dir${step.outcome === 'conflict' ? ' tone-danger' : ''}`}>${outcome}</span>
      </span>
      <${Size} shown=${open} files=${step.files.length} added=${step.added} removed=${step.removed} />
    </button>
    ${
      open
        ? html`<div class="branch-detail">
            ${
              step.conflicts.length > 0
                ? html`<${SubHead} text=${t('merge.conflictFiles', step.conflicts.length)} />
                    <div class="files">
                      ${step.conflicts.map((path) => html`<${FileRow} key=${path} path=${path} status="U" onOpen=${() => undefined} />`)}
                    </div>`
                : null
            }
            ${
              step.commits.length > 0
                ? html`<${SubHead}
                      text=${t('merge.commitsIn', step.commitCount)}
                      totals=${step.commits.every((commit) => commitShowsFiles(commit.oid, state)) ? totals(step.commits) : null}
                    />
                    <div class="files">
                      ${step.commits.map((commit) => html`<${CommitItem} key=${commit.oid} commit=${commit} />`)}
                    </div>`
                : null
            }
            ${
              step.files.length > 0
                ? html`<${SubHead} text=${t('merge.filesIn', step.files.length)} totals=${totals(step.files)} />
                    <div class="files">
                      ${step.files.map(
                        (file) =>
                          html`<${DiffFile}
                            key=${file.path}
                            source=${{ kind: 'branch', name: step.branch, path: file.path }}
                            file=${file}
                          />`
                      )}
                    </div>`
                : null
            }
          </div>`
        : null
    }
  </div>`
}

/** The merge preview: what each branch brings, what conflicts and is skipped, then one confirmation. */
function MergePreview({ plan }: { plan: MergePlan }) {
  const { busy } = useAppState()
  const merging = plan.steps.filter((step) => step.outcome === 'merge')
  const skipped = plan.steps.filter((step) => step.outcome === 'conflict')
  return html`<div class="status merge-preview" role="region" aria-label=${t('merge.previewTitle', plan.base)}>
    <div class="status-head">
      <${Icon} name="gitMerge" size=${14} />
      <span class="grow" style="font-weight:600">${t('merge.previewTitle', plan.base)}</span>
      <button class="icon-btn" title=${t('common.close')} aria-label=${t('common.close')} onClick=${cancelMerge}>
        <${Icon} name="x" size=${14} />
      </button>
    </div>
    <div class="status-body">
      ${plan.steps.map((step) => html`<${StepRow} key=${step.branch} step=${step} base=${plan.base} />`)}
    </div>
    <div class="status-foot">
      ${
        plan.uncommitted.length > 0
          ? html`<p class="notice warning" style="margin:0">
              ${t('merge.uncommittedStay', names(plan.uncommitted.map((each) => t('merge.uncommittedOne', each.branch, each.changes))))}
            </p>`
          : null
      }
      ${skipped.length > 0 ? html`<p class="xs muted" style="margin:0">${t('merge.skippedNote', names(skipped.map((step) => step.branch)))}</p>` : null}
      ${plan.blocked ? html`<p class="notice danger" style="margin:0">${plan.blocked}</p>` : null}
      <div class="row wrap">
        <button
          class="btn merge"
          disabled=${busy !== null || plan.blocked !== null || merging.length === 0}
          onClick=${() => void confirmMerge()}
        >
          <${Icon} name="gitMerge" size=${14} />${
            busy === t('busy.mergingBranches') ? t('merge.merging') : t('merge.confirm', merging.length, plan.base)
          }
        </button>
        <button class="btn ghost" disabled=${busy !== null} onClick=${cancelMerge}>${t('common.cancel')}</button>
      </div>
      <p class="xxs muted" style="margin:0">${t('merge.safety', plan.base)}</p>
    </div>
  </div>`
}

/** The question before a worktree goes, or every reason it cannot. */
function Removal({ tree }: { tree: MergedWorktree }) {
  const { removal, busy } = useAppState()
  if (removal?.tree !== tree && !(removal?.tree.dir === tree.dir && removal.tree.branch === tree.branch)) return null
  const { check, error } = removal
  const removing = busy === t('busy.removingWorktree')
  const cancel = html`<button class="btn sm ghost" disabled=${busy !== null} onClick=${closeRemoval}>
    ${t('common.cancel')}
  </button>`
  if (error)
    return html`<div class="notice danger removal" role="alert">
      <span>${error}</span>
      <div class="row">${cancel}</div>
    </div>`
  if (!check) return html`<p class="xs muted removal-note" role="status">${t('clean.looking')}</p>`
  if (check.blockers.length > 0)
    return html`<div class="notice warning removal" role="alert">
      <strong>${t('clean.refused')}</strong>
      <ul>
        ${check.blockers.map((each) => html`<li>${each}</li>`)}
      </ul>
      <div class="row">${cancel}</div>
    </div>`
  return html`<div class="notice warning removal" role="alert">
    <span>${t('clean.confirm', tree.dir, tree.branch, check.main ?? '')}</span>
    ${check.extras.length > 0 ? html`<span class="xs">${t('clean.extras', check.extras.join(', '))}</span>` : null}
    <div class="row wrap">
      <button class="btn sm danger" disabled=${busy !== null} onClick=${() => void confirmRemoval()}>
        ${removing ? t('clean.removing') : t('clean.remove')}
      </button>
      ${cancel}
    </div>
  </div>`
}

/** The branches with nothing left to merge: counted, and opened to those that still have a worktree. */
function MergedBranches({ overview, base }: { overview: BranchOverview; base: string }) {
  const { busy } = useAppState()
  const [open, setOpen] = useState(false)
  if (overview.merged === 0) return null
  const trees = overview.mergedWorktrees
  const line = t('branches.mergedHidden', overview.merged, base)
  if (trees.length === 0) return html`<p class="xxs muted" style="margin:0;padding:0 6px">${line}</p>`
  return html`<div>
    <button class="merged-line" aria-expanded=${open} title=${t('clean.openTitle')} onClick=${() => setOpen(!open)}>
      <${Icon} name="chevronRight" size=${12} class=${`chev${open ? ' open' : ''}`} />
      <span>${line} ${t('clean.withWorktree', trees.length)}</span>
    </button>
    ${
      open
        ? html`<div class="files">
            ${trees.map(
              (tree) =>
                html`<div key=${tree.dir}>
                  <div class="merged-row" title=${tree.dir}>
                    <${Icon} name="folderGit" size=${14} class="muted" />
                    <span class="file-text">
                      <span class="file-name">${tree.branch}</span>
                      <span class="file-dir">${t('branches.inWorktree', tree.name)}</span>
                    </span>
                    <button class="btn sm outline" disabled=${busy !== null} onClick=${() => void askRemoval(tree)}>
                      ${t('clean.remove')}
                    </button>
                  </div>
                  <${Removal} tree=${tree} />
                </div>`
            )}
          </div>`
        : null
    }
  </div>`
}

/** The section, folded shut until opened: every other branch against the base, and merging them into it. */
export function BranchesSection({ base }: { base: string }) {
  const state = useAppState()
  const { collapsed, branches, branchesError, selectedBranches, mergePlan, busy } = state
  const closed = collapsed.includes('branches')
  const listed = branches && branches.base === base ? branches : null
  const mergeable = listed?.branches.filter((branch) => branch.ahead > 0) ?? []
  const all = mergeable.length > 0 && mergeable.every((branch) => selectedBranches.includes(branch.name))
  return html`<section class="group">
    <${SectionHead}
      id="branches"
      title=${t('branches.title', base)}
      hint=${t('branches.hint', base)}
      icon="gitMerge"
      count=${listed ? listed.branches.length : null}
      totals=${listed?.branches.every((branch) => branchShowsFiles(branch.name, state)) ? totals(listed.branches) : null}
      actions=${closed ? [] : [{ icon: 'refreshCw', label: t('common.refresh'), run: () => void loadBranches() }]}
    />
    ${
      closed
        ? null
        : html`<div class="stack" style="gap:6px;padding:2px 0 0">
            ${branchesError ? html`<p class="notice danger">${t('branches.couldNotRead', branchesError)}</p>` : null}
            ${
              !listed
                ? branchesError
                  ? null
                  : html`<p class="xs muted" style="margin:0;padding:4px 6px">${t('branches.reading')}</p>`
                : listed.branches.length === 0
                  ? html`<p class="xs muted" style="margin:0;padding:4px 6px">${t('branches.none', base)}</p>`
                  : html`<div class="merge-bar">
                        <label class="row xs grow" style="gap:6px;cursor:pointer">
                          <input
                            type="checkbox"
                            checked=${all}
                            disabled=${mergeable.length === 0 || busy !== null}
                            onChange=${(event: Event) => selectBranch(null, (event.target as HTMLInputElement).checked)}
                          />
                          ${t('branches.selectAll')}
                        </label>
                        <span class="row">
                          <button
                            class="btn sm outline"
                            disabled=${selectedBranches.length === 0 || busy !== null || mergePlan === 'loading'}
                            onClick=${() => void previewMerge(selectedBranches)}
                          >
                            <${Icon}
                              name="gitMerge"
                              size=${14}
                            />${t('branches.mergeSelected', selectedBranches.length)}
                          </button>
                          <button
                            class="btn sm outline"
                            disabled=${mergeable.length === 0 || busy !== null || mergePlan === 'loading'}
                            onClick=${() => void previewMerge(mergeable.map((branch) => branch.name))}
                          >
                            ${t('branches.mergeAll')}
                          </button></span
                        >
                      </div>
                      ${
                        mergePlan === 'loading'
                          ? html`<p class="xs muted" style="margin:0;padding:4px 6px">${t('merge.checking')}</p>`
                          : mergePlan && 'error' in mergePlan
                            ? html`<p class="notice danger">${mergePlan.error}</p>`
                            : mergePlan
                              ? html`<${MergePreview} plan=${mergePlan} />`
                              : null
                      }
                      <div class="files">
                        ${listed.branches.map((branch) => html`<${BranchRow} key=${branch.name} branch=${branch} base=${base} />`)}
                      </div>`
            }
            ${
              listed?.truncated
                ? html`<p class="xxs muted" style="margin:0;padding:0 6px">
                    ${t('branches.truncated', listed.branches.length)}
                  </p>`
                : null
            }
            ${listed ? html`<${MergedBranches} overview=${listed} base=${base} />` : null}
          </div>`
    }
  </section>`
}
