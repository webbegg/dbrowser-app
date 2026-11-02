/**
 * A project's local changes, the way a pull request would show them: the
 * working tree compared with the merge-base of `HEAD` and the default
 * branch. That covers committed-but-unpushed work, uncommitted edits and
 * untracked (not ignored) files, which count as added.
 *
 * The renderer names a project only; main resolves its folder and runs git.
 * Answers follow the `{ ok: true, … } | { ok: false, error }` convention, and
 * every failure is a typed error the panel can explain, never a guess.
 */

export const MAX_LOCAL_CHANGES_PROJECT_ID_LENGTH = 256

export interface LocalChangesInput {
  readonly projectId: string
}

export type LocalChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed'

export interface LocalChangedFile {
  /** Relative to the project's folder, with `/` separators. */
  readonly path: string
  /** The path before a rename; `null` otherwise. */
  readonly previousPath: string | null
  readonly status: LocalChangeStatus
  /** Lines added and removed; both 0 for a binary file. */
  readonly additions: number
  readonly deletions: number
  readonly binary: boolean
}

export type LocalChangesErrorKind =
  | 'project_not_found'
  | 'not_a_repository'
  | 'no_default_branch'
  | 'git_unavailable'
  | 'timeout'
  | 'failed'

export interface LocalChangesError {
  readonly kind: LocalChangesErrorKind
  readonly message: string
}

export interface LocalChanges {
  /** The checked-out branch, or `null` when `HEAD` is detached. */
  readonly branch: string | null
  /** The default branch's short name, for example `main`. */
  readonly defaultBranch: string
  /** The ref the diff base comes from, for example `origin/main` or `main`. */
  readonly defaultBranchRef: string
  /** The merge-base commit of `HEAD` and the default branch. */
  readonly mergeBase: string
  /** Sorted by path. */
  readonly files: readonly LocalChangedFile[]
}

export type LocalChangesResponse =
  | ({ readonly ok: true; readonly fetchedAt: string } & LocalChanges)
  | { readonly ok: false; readonly error: LocalChangesError }

/**
 * The project's local git status, for the Checks tab: work that is not on
 * the remote yet. Uncommitted files are counted in the project's folder only
 * (a project inside a larger repository sees its own files); unpushed
 * commits are the branch's.
 */
export interface LocalGitStatus {
  /** The checked-out branch, or `null` when `HEAD` is detached. */
  readonly branch: string | null
  /** The branch's upstream, for example `origin/feature`; `null` when it has none. */
  readonly upstream: string | null
  /** Files with uncommitted changes, staged or not, untracked (not ignored) ones included. */
  readonly uncommittedFiles: number
  /**
   * Commits on `HEAD` that are not on the upstream, or on no remote branch at
   * all when there is no upstream; `null` when the repository has no remote
   * branches to compare with.
   */
  readonly unpushedCommits: number | null
}

export type LocalGitStatusResponse =
  | ({ readonly ok: true; readonly fetchedAt: string } & LocalGitStatus)
  | { readonly ok: false; readonly error: LocalChangesError }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The renderer's input, reduced to the project id; anything else is dropped. */
export function decodeLocalChangesInput(value: unknown): LocalChangesInput | null {
  if (!isRecord(value)) return null
  const { projectId } = value
  if (
    typeof projectId !== 'string' ||
    projectId.length === 0 ||
    projectId.length > MAX_LOCAL_CHANGES_PROJECT_ID_LENGTH
  ) {
    return null
  }
  return { projectId }
}
