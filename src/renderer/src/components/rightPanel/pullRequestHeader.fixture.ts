/**
 * Pull request details for the header's tests: an open, mergeable pull
 * request of acme/web with one passing check, overridden field by field.
 */
import type { PullRequestCheck, PullRequestDetail } from '@shared/contracts/pullRequestDetail'

export const FETCHED_AT = '2026-11-02T12:00:00.000Z'

export function check(bucket: PullRequestCheck['bucket']): PullRequestCheck {
  return {
    kind: 'check-run',
    name: `ci-${bucket}`,
    workflow: null,
    bucket,
    description: null,
    url: null,
    required: true
  }
}

export function detail(overrides: Partial<PullRequestDetail> = {}): PullRequestDetail {
  return {
    projectId: 'web',
    repository: 'acme/web',
    number: 42,
    nodeId: 'PR_42',
    title: 'Header',
    url: 'https://github.com/acme/web/pull/42',
    body: '',
    state: 'open',
    isDraft: false,
    mergeability: 'mergeable',
    mergeStateStatus: 'clean',
    reviewDecision: null,
    author: null,
    headBranch: 'feat/header',
    baseBranch: 'main',
    headSha: 'a'.repeat(40),
    baseSha: 'b'.repeat(40),
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    createdAt: FETCHED_AT,
    updatedAt: FETCHED_AT,
    mergedAt: null,
    closedAt: null,
    labels: [],
    requestedReviewers: [],
    checks: { state: 'passing', items: [check('passing')], truncated: false },
    viewerPermission: 'write',
    viewerDidAuthor: true,
    ...overrides
  }
}
