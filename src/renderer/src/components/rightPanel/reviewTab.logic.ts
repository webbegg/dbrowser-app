/**
 * What the right panel's Review tab offers: a review of the project's
 * changes by the agent, against the merge-base with the default branch the
 * local-changes service resolved. Until those changes are known, when there
 * are none, or before the first commit (no branch to review against), the tab
 * says why instead of offering the review.
 */
import type { ProjectLocalChanges } from '@renderer/localChangesStore'
import type { AgentPromptBase } from './agentPrompts.logic'

export type ReviewTabView =
  | {
      readonly kind: 'ready'
      readonly base: AgentPromptBase
      readonly shortMergeBase: string
      readonly fileCount: number
    }
  | { readonly kind: 'unavailable'; readonly reason: string }

const SHORT_SHA_LENGTH = 7

export function reviewTabView(entry: ProjectLocalChanges): ReviewTabView {
  const { response } = entry
  if (response === null) {
    return { kind: 'unavailable', reason: entry.loadError ?? 'Reading changes…' }
  }
  if (!response.ok) return { kind: 'unavailable', reason: response.error.message }
  if (response.noCommits) {
    return {
      kind: 'unavailable',
      reason: 'No commits yet: commit once to review changes against it.'
    }
  }
  const { branch, defaultBranch, defaultBranchRef, mergeBase, files } = response
  if (files.length === 0) {
    return { kind: 'unavailable', reason: `No changes against ${defaultBranch} to review.` }
  }
  return {
    kind: 'ready',
    base: { branch, defaultBranch, defaultBranchRef, mergeBase },
    shortMergeBase: mergeBase.slice(0, SHORT_SHA_LENGTH),
    fileCount: files.length
  }
}
