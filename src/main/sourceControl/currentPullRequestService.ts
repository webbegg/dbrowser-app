/**
 * The pull request of a project's current branch, for the right panel's
 * header: the checked-out branch is read with git in the project's folder
 * (`GitBranchReader`), then the pull request service finds the pull request
 * whose head is that branch (`pullRequestForBranch`).
 *
 * Every answer names the branch when git read one, so the header can show it
 * beside a failure. A detached HEAD looks nothing up.
 */
import type {
  CurrentPullRequestError,
  CurrentPullRequestInput,
  CurrentPullRequestResponse
} from '@shared/contracts/currentPullRequest'
import type { Project } from '@shared/contracts/project'
import type { GitBranchReader, GitBranchState } from './gitBranchReader'
import type { PullRequestService } from './pullRequestService'

export interface CurrentPullRequestService {
  current(input: CurrentPullRequestInput): Promise<CurrentPullRequestResponse>
}

/** The error a branch read that found no branch answers with; null when it found one. */
function branchError(state: GitBranchState): CurrentPullRequestError | null {
  switch (state.kind) {
    case 'not_a_repository':
      return { kind: 'not_a_repository', message: 'The project folder is not a git repository.' }
    case 'git_unavailable':
      return { kind: 'git_unavailable', message: 'Git is not installed or not on the PATH.' }
    case 'timeout':
      return { kind: 'timeout', message: 'Git took too long to answer.' }
    case 'failed':
      return { kind: 'failed', message: state.message }
    default:
      return null
  }
}

export function createCurrentPullRequestService(options: {
  /** Main's project lookup: the renderer names a project, never a path. */
  readonly getProject: (projectId: string) => Promise<Project | null>
  readonly branches: GitBranchReader
  readonly pullRequests: Pick<PullRequestService, 'pullRequestForBranch'>
  readonly now?: () => number
}): CurrentPullRequestService {
  const now = options.now ?? Date.now
  return {
    current: async (input) => {
      const project = await options.getProject(input.projectId)
      if (project === null) {
        return {
          ok: false,
          branch: null,
          error: { kind: 'project_not_found', message: 'The project no longer exists.' }
        }
      }
      const state = await options.branches.read(project.workspaceRoot)
      const error = branchError(state)
      if (error !== null) return { ok: false, branch: null, error }
      if (state.kind !== 'branch') {
        return {
          ok: true,
          branch: null,
          repository: null,
          pullRequest: null,
          fetchedAt: new Date(now()).toISOString()
        }
      }
      const answer = await options.pullRequests.pullRequestForBranch({
        projectId: project.id,
        branch: state.name,
        headSha: state.headSha,
        refresh: input.refresh === true
      })
      return answer.ok
        ? { ...answer, branch: state.name }
        : { ok: false, branch: state.name, error: answer.error }
    }
  }
}
