/**
 * One pull request's changes, file by file, for the Code tab. Main reads the
 * unified diff with the reader's token, or GitHub's paged file list when the
 * diff is too large to serve, and the renderer only ever sees this shape.
 *
 * Each file's `patch` is its own section of a git unified diff (the
 * `diff --git` header and the hunks), so a viewer that parses patches, such
 * as `@pierre/diffs`' `parsePatchFiles`, reads one file or all of them joined.
 */
import type { PullRequestDetailError, PullRequestDetailInput } from './pullRequestDetail'

/** The same question as the detail: a project, the repository its remote names, a number. */
export type PullRequestDiffInput = PullRequestDetailInput

/** GitHub's file statuses. `changed` is a mode change with no lines changed. */
export type PullRequestDiffFileStatus =
  'added' | 'modified' | 'removed' | 'renamed' | 'copied' | 'changed' | 'unchanged'

export interface PullRequestDiffFile {
  readonly path: string
  /** The path before a rename or the source of a copy; null otherwise. */
  readonly previousPath: string | null
  readonly status: PullRequestDiffFileStatus
  readonly additions: number
  readonly deletions: number
  /** This file's unified diff section (header and hunks); null when it has no hunks. */
  readonly patch: string | null
  /** A binary file, which has no lines to show. */
  readonly binary: boolean
  /** GitHub changed lines here but withheld the hunks as too large. */
  readonly patchMissing: boolean
}

export interface PullRequestDiff {
  readonly projectId: string
  readonly repository: string
  readonly number: number
  /** The head and base commits when the read began; null when GitHub did not say. */
  readonly headSha: string | null
  readonly baseSha: string | null
  /** `diff`: the whole unified diff; `files`: GitHub's paged file list, used when the diff is too large. */
  readonly source: 'diff' | 'files'
  readonly files: ReadonlyArray<PullRequestDiffFile>
  /** Summed over `files`. */
  readonly additions: number
  readonly deletions: number
  /** GitHub's count of changed files; more than `files.length` when `truncated`. */
  readonly changedFiles: number
  /** GitHub has more files than it lists (3000 at most), so some are missing. */
  readonly truncated: boolean
}

export type PullRequestDiffError =
  | PullRequestDetailError
  | {
      /** Even the file list was too large to read. */
      readonly kind: 'too_large'
      readonly message: string
    }

export type PullRequestDiffResponse =
  | { readonly ok: true; readonly diff: PullRequestDiff; readonly fetchedAt: string }
  | { readonly ok: false; readonly error: PullRequestDiffError }
