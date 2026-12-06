// Which of a folder's changed files also have uncommitted edits in another worktree of the same
// repository, so two agents on one file are seen before the merge. Read-only, and it runs nothing of
// its own: each worktree's paths come from the `git status` the header's picker already reads.
import type { WorkingChange, WorkingTree } from '../protocol.ts'
import { isFolderRow } from './changes.ts'

/** Changed paths kept of each worktree at most: past these an overlap may go unmarked. */
export const MAX_COMPARED_PATHS = 2_000

/** A worktree's changed files as the picker last read them. */
export type Edits = {
  /** The Git folder every worktree of one repository shares; null when the folder is no checkout of its own. */
  repo: string | null
  paths: ReadonlySet<string>
}

/** The files these changes edit: a rename touches both its names, a nested checkout is no file of this one. */
export function editedPaths(changes: readonly WorkingChange[], max = MAX_COMPARED_PATHS): Set<string> {
  const paths = new Set<string>()
  for (const change of changes) {
    if (change.nested || isFolderRow(change.path)) continue
    for (const path of namesOf(change)) {
      if (paths.size >= max) return paths
      paths.add(path)
    }
  }
  return paths
}

const namesOf = (change: WorkingChange) =>
  change.status === 'R' && change.from ? [change.path, change.from] : [change.path]

/**
 * Marks each changed file another worktree of `here`'s repository has edits in too. The worktrees are
 * listed once and each row names them by place, so thousands of rows stay a small message.
 */
export function withOverlaps(
  tree: WorkingTree,
  here: Edits | null,
  others: readonly { dir: string; name: string; edits: Edits | null }[]
): WorkingTree {
  const repo = here?.repo
  if (!repo) return tree
  const peers = others.filter((each) => each.edits?.repo === repo && each.edits.paths.size > 0)
  if (peers.length === 0) return tree
  const alsoIn: { dir: string; name: string }[] = []
  const places = new Map<(typeof peers)[number], number>()
  const changes = tree.changes.map((change) => {
    if (change.nested || isFolderRow(change.path)) return change
    const found = peers.filter((peer) => namesOf(change).some((path) => peer.edits!.paths.has(path)))
    if (found.length === 0) return change
    return {
      ...change,
      alsoIn: found.map((peer) => {
        const known = places.get(peer)
        if (known !== undefined) return known
        places.set(peer, alsoIn.length)
        return alsoIn.push({ dir: peer.dir, name: peer.name }) - 1
      })
    }
  })
  return alsoIn.length > 0 ? { ...tree, changes, alsoIn } : tree
}
