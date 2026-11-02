/**
 * What the header's Merge button does for a merge status. A finished pull
 * request, a draft or conflicts disable it, since GitHub would refuse.
 * Failing or still-running checks only discourage a merge, so they put a
 * confirmation in front of it. Anything else (branch protection, GitHub
 * still computing mergeability) is left to GitHub, whose refusal says why.
 */
import type { PullRequestMergeStatus } from './pullRequestHeader.logic'

export type PullRequestMergeAction =
  | { readonly kind: 'disabled'; readonly reason: string }
  | { readonly kind: 'merge' }
  | { readonly kind: 'confirm'; readonly title: string; readonly description: string }

export function pullRequestMergeAction(
  status: PullRequestMergeStatus,
  number: number
): PullRequestMergeAction {
  switch (status) {
    case 'conflicts':
      return { kind: 'disabled', reason: 'Resolve the merge conflicts first' }
    case 'draft':
      return { kind: 'disabled', reason: 'Mark the pull request ready for review first' }
    case 'merged':
      return { kind: 'disabled', reason: 'Already merged' }
    case 'closed':
      return { kind: 'disabled', reason: 'The pull request is closed' }
    case 'checks_failing':
      return {
        kind: 'confirm',
        title: 'Merge with failing checks?',
        description: `Some checks on #${number} are failing. Squash and merge it anyway?`
      }
    case 'checks_running':
      return {
        kind: 'confirm',
        title: 'Merge before checks finish?',
        description: `Checks on #${number} are still running. Squash and merge it anyway?`
      }
    case 'ready':
    case 'blocked':
    case 'checking':
      return { kind: 'merge' }
  }
}
