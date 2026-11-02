/**
 * What the Checks tab shows, apart from its markup: the pull request's
 * checks grouped by result, its unresolved review threads, the project's
 * local git status as plain lines, and the note that replaces the pull
 * request's sections when the branch has none (or cannot have one).
 *
 * Main folds GitHub's results into five buckets; the tab groups them in
 * four, as Conductor does: a neutral conclusion neither passed nor failed, so
 * it sits with the skipped checks.
 */
import type { LocalChangesErrorKind } from '@shared/contracts/localChanges'
import type { PullRequestCheck, PullRequestCheckBucket } from '@shared/contracts/pullRequestDetail'
import type { PullRequestReviewThread } from '@shared/contracts/pullRequestReviewThreads'
import type { ProjectLocalGitStatus } from '@renderer/localGitStatusStore'
import type { PullRequestHeaderView } from './pullRequestHeader.logic'

/** How often the Checks tab reads the local git status again while it is showing. */
export const CHECKS_REFRESH_INTERVAL_MS = 5_000

export type CheckGroupKey = 'failing' | 'pending' | 'passing' | 'skipped'

const GROUP_ORDER: readonly CheckGroupKey[] = ['failing', 'pending', 'passing', 'skipped']

const GROUP_OF_BUCKET: Readonly<Record<PullRequestCheckBucket, CheckGroupKey>> = {
  failing: 'failing',
  pending: 'pending',
  passing: 'passing',
  skipped: 'skipped',
  neutral: 'skipped'
}

export const CHECK_GROUP_LABEL: Readonly<Record<CheckGroupKey, string>> = {
  failing: 'Failing',
  pending: 'Pending',
  passing: 'Passing',
  skipped: 'Skipped'
}

export interface CheckGroup {
  readonly key: CheckGroupKey
  readonly checks: readonly PullRequestCheck[]
}

/** The groups that hold a check, failing first; checks keep GitHub's order within a group. */
export function groupPullRequestChecks(checks: readonly PullRequestCheck[]): CheckGroup[] {
  return GROUP_ORDER.map((key) => ({
    key,
    checks: checks.filter((check) => GROUP_OF_BUCKET[check.bucket] === key)
  })).filter((group) => group.checks.length > 0)
}

export function unresolvedReviewThreads(
  threads: readonly PullRequestReviewThread[]
): PullRequestReviewThread[] {
  return threads.filter((thread) => !thread.isResolved)
}

/** The line a thread is on now, or the one it was written against once outdated. */
export function reviewThreadLine(thread: PullRequestReviewThread): number | null {
  return thread.line ?? thread.originalLine
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

export type GitStatusTone = 'clean' | 'pending' | 'muted'

export interface GitStatusLine {
  readonly key: 'uncommitted' | 'unpushed'
  readonly text: string
  readonly tone: GitStatusTone
}

export type GitStatusView =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'lines'
      readonly lines: readonly GitStatusLine[]
      readonly upstream: string | null
    }
  | { readonly kind: 'error'; readonly title: string; readonly detail: string | null }

const ERROR_TITLES: Readonly<Record<LocalChangesErrorKind, string>> = {
  not_a_repository: 'Not a git repository',
  no_default_branch: 'Could not read git status',
  git_unavailable: 'Git is not available',
  timeout: 'Git took too long',
  failed: 'Could not read git status',
  project_not_found: 'Could not read git status'
}

/** The local git status as lines, or why it could not be read. */
export function gitStatusView(entry: ProjectLocalGitStatus): GitStatusView {
  const { response, loadError } = entry
  if (response === null) {
    return loadError === null
      ? { kind: 'loading' }
      : { kind: 'error', title: 'Could not read git status', detail: loadError }
  }
  if (!response.ok) {
    return {
      kind: 'error',
      title: ERROR_TITLES[response.error.kind],
      detail: response.error.message
    }
  }
  const uncommitted: GitStatusLine =
    response.uncommittedFiles === 0
      ? { key: 'uncommitted', text: 'No uncommitted changes', tone: 'clean' }
      : {
          key: 'uncommitted',
          text: plural(response.uncommittedFiles, 'uncommitted file', 'uncommitted files'),
          tone: 'pending'
        }
  const unpushed: GitStatusLine =
    response.unpushedCommits === null
      ? { key: 'unpushed', text: 'No remote to push to', tone: 'muted' }
      : response.unpushedCommits === 0
        ? { key: 'unpushed', text: 'No unpushed commits', tone: 'clean' }
        : {
            key: 'unpushed',
            text: plural(response.unpushedCommits, 'unpushed commit', 'unpushed commits'),
            tone: 'pending'
          }
  return { kind: 'lines', lines: [uncommitted, unpushed], upstream: response.upstream }
}

/**
 * What stands in for the pull request's sections: nothing while it loads or
 * when there is one, otherwise a note saying there is no pull request and why.
 */
export function noPullRequestNote(
  view: PullRequestHeaderView
): { readonly title: string; readonly detail: string } | null {
  switch (view.kind) {
    case 'loading':
    case 'pull_request':
      return null
    case 'no_pull_request':
      return {
        title: 'No pull request',
        detail:
          view.branch === null
            ? 'HEAD is detached, so there are no checks or review threads to show.'
            : `${view.branch} has no pull request yet, so there are no checks or review threads to show.`
      }
    case 'notice':
      return {
        title: 'No pull request',
        detail: view.title
      }
  }
}
