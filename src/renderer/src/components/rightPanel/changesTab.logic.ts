/**
 * What the Changes tab shows for a project's local changes: each row's
 * directory and file name, its status badge, the tab label's count, and the
 * empty or error state. Every state comes from main's typed answer (or a
 * call that failed), never from guessing at an empty list.
 */
import type { LocalChangesErrorKind, LocalChangeStatus } from '@shared/contracts/localChanges'
import type { ProjectLocalChanges } from '@renderer/localChangesStore'

/** How often the Changes tab reads again while it is showing. */
export const CHANGES_REFRESH_INTERVAL_MS = 5_000

/** `src/app/main.ts` → `src/app/` and `main.ts`; a top-level file has no directory. */
export function splitChangedPath(path: string): { directory: string; name: string } {
  const slash = path.lastIndexOf('/')
  return slash < 0
    ? { directory: '', name: path }
    : { directory: path.slice(0, slash + 1), name: path.slice(slash + 1) }
}

/** The same letters and colors as the pull request diff's file tree. */
export const CHANGE_STATUS_BADGE: Readonly<
  Record<
    LocalChangeStatus,
    { readonly letter: string; readonly label: string; readonly className: string }
  >
> = {
  added: {
    letter: 'A',
    label: 'Added',
    className: 'bg-diff-addition/15 text-diff-addition-foreground'
  },
  deleted: { letter: 'D', label: 'Deleted', className: 'bg-diff-deletion/15 text-diff-deletion' },
  renamed: { letter: 'R', label: 'Renamed', className: 'bg-info/15 text-info-foreground' },
  modified: { letter: 'M', label: 'Modified', className: 'bg-warning/15 text-warning-foreground' }
}

export type ChangesView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'files' }
  | { readonly kind: 'empty'; readonly title: string; readonly description: string }

const ERROR_TITLES: Readonly<Record<LocalChangesErrorKind, string>> = {
  not_a_repository: 'Not a git repository',
  no_default_branch: 'No default branch',
  git_unavailable: 'Git is not available',
  timeout: 'Git took too long',
  failed: 'Could not read changes',
  project_not_found: 'Could not read changes'
}

const ERROR_DESCRIPTIONS: Partial<Readonly<Record<LocalChangesErrorKind, string>>> = {
  not_a_repository:
    "Changes compares the project's folder with its default branch, so it needs git.",
  no_default_branch: 'There is no origin/HEAD, main or master branch to compare with.',
  git_unavailable: 'Install git, or make sure it is on your PATH, then come back to this tab.',
  timeout: 'The repository took too long to read. It is read again in a few seconds.'
}

/** The tab's body: the list, or the state that explains why there is none. */
export function changesView(entry: ProjectLocalChanges): ChangesView {
  const { response } = entry
  if (entry.loadError !== null) {
    return { kind: 'empty', title: ERROR_TITLES.failed, description: entry.loadError }
  }
  if (response === null) return { kind: 'loading' }
  if (!response.ok) {
    return {
      kind: 'empty',
      title: ERROR_TITLES[response.error.kind],
      description: ERROR_DESCRIPTIONS[response.error.kind] ?? response.error.message
    }
  }
  if (response.files.length === 0) {
    return {
      kind: 'empty',
      title: 'No changes',
      description: `This branch matches ${response.defaultBranch}.`
    }
  }
  return { kind: 'files' }
}

/** The count on the tab label: changed files, once there are any. */
export function changesCount(entry: ProjectLocalChanges): number | null {
  const { response } = entry
  if (response === null || !response.ok || response.files.length === 0) return null
  return response.files.length
}
