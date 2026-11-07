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
  /**
   * The repository has no commits yet (an unborn `HEAD`): there is no default
   * branch to compare with, so `defaultBranch` and `defaultBranchRef` are `''`
   * and `mergeBase` is the empty tree, which makes every file added.
   */
  readonly noCommits?: boolean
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

/**
 * One changed file's patch, read on demand when the panel opens the file.
 * `path` is a path the Changes list named; main answers only for a path in
 * its own current listing, so the renderer cannot ask for any other file.
 */
export interface LocalFilePatchInput {
  readonly projectId: string
  readonly path: string
}

export const MAX_LOCAL_FILE_PATH_LENGTH = 4096

export type LocalFilePatchErrorKind = LocalChangesErrorKind | 'not_changed'

export interface LocalFilePatchError {
  readonly kind: LocalFilePatchErrorKind
  readonly message: string
}

export interface LocalFilePatch {
  readonly path: string
  readonly previousPath: string | null
  readonly status: LocalChangeStatus
  /**
   * The file's own section of a git unified diff (the `diff --git` header and
   * its hunks), the same shape as a pull request diff file's `patch`, so the
   * same parser and code view render it. `null` for a binary file or one too
   * large to show.
   */
  readonly patch: string | null
  readonly binary: boolean
  /** The patch passed the size the panel shows. */
  readonly tooLarge: boolean
}

export type LocalFilePatchResponse =
  | ({ readonly ok: true; readonly fetchedAt: string } & LocalFilePatch)
  | { readonly ok: false; readonly error: LocalFilePatchError }

/** The renderer's input: a project id and one relative path; anything else is dropped. */
export function decodeLocalFilePatchInput(value: unknown): LocalFilePatchInput | null {
  const project = decodeLocalChangesInput(value)
  if (project === null || !isRecord(value)) return null
  const { path } = value
  if (
    typeof path !== 'string' ||
    path.length === 0 ||
    path.length > MAX_LOCAL_FILE_PATH_LENGTH ||
    path.includes('\0')
  ) {
    return null
  }
  return { projectId: project.projectId, path }
}
