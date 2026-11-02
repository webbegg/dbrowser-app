/**
 * The titles a right panel view shows when git could not answer, the same in
 * every view (Changes, All files, the Checks tab's git status, the pull
 * request header). Any other failure gets the view's own "Could not ..."
 * title.
 */
import type { LocalChangesErrorKind } from '@shared/contracts/localChanges'

type GitFailureKind = Extract<
  LocalChangesErrorKind,
  'not_a_repository' | 'git_unavailable' | 'timeout'
>

export const GIT_READ_ERROR_TITLES: Readonly<Record<GitFailureKind, string>> = {
  not_a_repository: 'Not a git repository',
  git_unavailable: 'Git is not available',
  timeout: 'Git took too long'
}

/** What to do when git is missing, for a tab that is read again when shown. */
export const GIT_UNAVAILABLE_DESCRIPTION =
  'Install git, or make sure it is on your PATH, then come back to this tab.'

/** The shared title when git could not answer, otherwise `fallback`. */
export function gitReadErrorTitle(kind: LocalChangesErrorKind, fallback: string): string {
  return kind in GIT_READ_ERROR_TITLES ? GIT_READ_ERROR_TITLES[kind as GitFailureKind] : fallback
}
