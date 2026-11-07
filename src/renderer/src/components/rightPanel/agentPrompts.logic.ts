/**
 * The prompts the right panel hands to the agent panel: Review asks Claude
 * to review the project's changes, and Create PR asks it to open a pull
 * request for a branch that has none. Both name the default branch and the
 * merge-base the local-changes service resolved, so the agent looks at the
 * same diff the Changes tab shows. Each prompt is one line: the agent panel
 * submits it with Enter (see `agentPromptInput`).
 */
import type { LocalChanges, LocalChangesResponse } from '@shared/contracts/localChanges'

/** What the prompts need from the local-changes answer. */
export type AgentPromptBase = Pick<
  LocalChanges,
  'branch' | 'defaultBranch' | 'defaultBranchRef' | 'mergeBase'
>

export function reviewPrompt(base: AgentPromptBase): string {
  const subject = base.branch === null ? 'the checked-out commit' : `branch \`${base.branch}\``
  return [
    `Review the changes on ${subject} against the default branch \`${base.defaultBranch}\`.`,
    `The diff base is the merge-base \`${base.mergeBase}\` of HEAD and \`${base.defaultBranchRef}\`:`,
    `read the changes with \`git diff ${base.mergeBase}\` (committed and uncommitted work)`,
    'and `git status --short` (untracked files).',
    'Report bugs, risks and suggested fixes, grouped by file with line references.',
    'Do not modify any files.'
  ].join(' ')
}

/**
 * The base Create PR names: the local changes when they were read for `branch`
 * and the repository has a commit to compare with, else `null` (the prompt
 * then leaves the base to the repository's default).
 */
export function createPullRequestBase(
  response: LocalChangesResponse | null,
  branch: string
): AgentPromptBase | null {
  return response?.ok && response.branch === branch && !response.noCommits ? response : null
}

/** `base` is `null` while the local changes are unknown; the prompt then names no base. */
export function createPullRequestPrompt(branch: string, base: AgentPromptBase | null): string {
  const into =
    base === null
      ? "the repository's default branch"
      : `the default branch \`${base.defaultBranch}\``
  const command = base === null ? '`gh pr create`' : `\`gh pr create --base ${base.defaultBranch}\``
  const since =
    base === null
      ? 'the changes on the branch'
      : `the changes since the merge-base \`${base.mergeBase}\``
  return [
    `Create a GitHub pull request for branch \`${branch}\` into ${into}.`,
    'Commit any uncommitted changes with a descriptive message, push the branch to origin,',
    `then open the pull request with ${command}, with a title and description`,
    `that summarize ${since}.`,
    'Reply with the pull request URL.'
  ].join(' ')
}
