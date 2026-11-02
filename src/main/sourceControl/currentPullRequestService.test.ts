import { describe, expect, it, vi } from 'vitest'

import type { PullRequestForBranchResponse } from '@shared/contracts/currentPullRequest'
import type { PullRequestDetail } from '@shared/contracts/pullRequestDetail'
import type { Project } from '@shared/contracts/project'
import { createCurrentPullRequestService } from './currentPullRequestService'
import type { GitBranchState } from './gitBranchReader'
import type { PullRequestForBranchInput } from './pullRequestService'

const NOW = Date.parse('2026-11-02T12:00:00Z')
const PROJECT: Project = {
  id: 'web',
  title: 'web',
  workspaceRoot: '/repo/web',
  createdAt: '2026-10-01T00:00:00.000Z',
  lastOpenedAt: '2026-10-01T00:00:00.000Z'
}
const DETAIL = { number: 7, url: 'https://github.com/acme/web/pull/7' } as PullRequestDetail

function setup(
  branch: GitBranchState,
  answer: PullRequestForBranchResponse = {
    ok: true,
    repository: 'acme/web',
    pullRequest: DETAIL,
    fetchedAt: new Date(NOW).toISOString()
  }
): {
  service: ReturnType<typeof createCurrentPullRequestService>
  read: ReturnType<typeof vi.fn>
  pullRequestForBranch: ReturnType<
    typeof vi.fn<(input: PullRequestForBranchInput) => Promise<PullRequestForBranchResponse>>
  >
} {
  const read = vi.fn(async () => branch)
  const pullRequestForBranch = vi.fn<
    (input: PullRequestForBranchInput) => Promise<PullRequestForBranchResponse>
  >(async () => answer)
  const service = createCurrentPullRequestService({
    getProject: async (id) => (id === PROJECT.id ? PROJECT : null),
    branches: { read },
    pullRequests: { pullRequestForBranch },
    now: () => NOW
  })
  return { service, read, pullRequestForBranch }
}

describe('createCurrentPullRequestService', () => {
  it("looks up the checked-out branch's pull request in the project's folder", async () => {
    const { service, read, pullRequestForBranch } = setup({
      kind: 'branch',
      name: 'feat/header',
      headSha: 'c'.repeat(40)
    })
    await expect(service.current({ projectId: 'web', refresh: true })).resolves.toEqual({
      ok: true,
      branch: 'feat/header',
      repository: 'acme/web',
      pullRequest: DETAIL,
      fetchedAt: new Date(NOW).toISOString()
    })
    expect(read).toHaveBeenCalledWith('/repo/web')
    expect(pullRequestForBranch).toHaveBeenCalledWith({
      projectId: 'web',
      branch: 'feat/header',
      headSha: 'c'.repeat(40),
      refresh: true
    })
  })

  it('keeps the branch name with a pull request lookup that failed', async () => {
    const { service } = setup(
      { kind: 'branch', name: 'feat/header', headSha: null },
      { ok: false, error: { kind: 'no_github_remote', message: 'No GitHub remote.' } }
    )
    await expect(service.current({ projectId: 'web' })).resolves.toEqual({
      ok: false,
      branch: 'feat/header',
      error: { kind: 'no_github_remote', message: 'No GitHub remote.' }
    })
  })

  it('looks nothing up on a detached HEAD', async () => {
    const { service, pullRequestForBranch } = setup({ kind: 'detached' })
    await expect(service.current({ projectId: 'web' })).resolves.toEqual({
      ok: true,
      branch: null,
      repository: null,
      pullRequest: null,
      fetchedAt: new Date(NOW).toISOString()
    })
    expect(pullRequestForBranch).not.toHaveBeenCalled()
  })

  it.each([
    [{ kind: 'not_a_repository' }, 'not_a_repository'],
    [{ kind: 'git_unavailable' }, 'git_unavailable'],
    [{ kind: 'timeout' }, 'timeout'],
    [{ kind: 'failed', message: 'boom' }, 'failed']
  ] as const)('answers %o as a typed %s error', async (branch, kind) => {
    const { service, pullRequestForBranch } = setup(branch)
    const response = await service.current({ projectId: 'web' })
    expect(response).toMatchObject({ ok: false, branch: null, error: { kind } })
    expect(pullRequestForBranch).not.toHaveBeenCalled()
  })

  it('answers project_not_found for an unknown project without running git', async () => {
    const { service, read } = setup({ kind: 'detached' })
    await expect(service.current({ projectId: 'gone' })).resolves.toMatchObject({
      ok: false,
      branch: null,
      error: { kind: 'project_not_found' }
    })
    expect(read).not.toHaveBeenCalled()
  })
})
