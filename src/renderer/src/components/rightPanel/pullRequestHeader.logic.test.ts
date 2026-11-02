import { describe, expect, it } from 'vitest'

import type { CurrentPullRequestResponse } from '@shared/contracts/currentPullRequest'
import type { PullRequestDetail } from '@shared/contracts/pullRequestDetail'
import { check, detail, FETCHED_AT } from './pullRequestHeader.fixture'
import {
  PULL_REQUEST_MERGE_STATUS_LABEL,
  pullRequestHeaderView,
  pullRequestMergeStatus
} from './pullRequestHeader.logic'

describe('pullRequestMergeStatus', () => {
  it.each<[string, Partial<PullRequestDetail>, string]>([
    ['clean with passing checks', {}, 'ready'],
    ['clean with no checks', { checks: { state: null, items: [], truncated: false } }, 'ready'],
    ['has_hooks', { mergeStateStatus: 'has_hooks' }, 'ready'],
    [
      'unstable from a failing optional check',
      {
        mergeStateStatus: 'unstable',
        checks: { state: 'passing', items: [check('passing')], truncated: false }
      },
      'ready'
    ],
    [
      'pending checks',
      {
        mergeStateStatus: 'blocked',
        checks: { state: 'pending', items: [check('pending')], truncated: false }
      },
      'checks_running'
    ],
    [
      'failing checks',
      {
        mergeStateStatus: 'unstable',
        checks: { state: 'failing', items: [check('failing'), check('pending')], truncated: false }
      },
      'checks_failing'
    ],
    [
      'a failing check the rollup still calls pending',
      {
        checks: { state: 'pending', items: [check('failing'), check('pending')], truncated: false }
      },
      'checks_failing'
    ],
    ['conflicts', { mergeability: 'conflicting', mergeStateStatus: 'dirty' }, 'conflicts'],
    [
      'dirty before mergeability settles',
      { mergeability: 'unknown', mergeStateStatus: 'dirty' },
      'conflicts'
    ],
    [
      'conflicts outrank failing checks',
      {
        mergeability: 'conflicting',
        checks: { state: 'failing', items: [check('failing')], truncated: false }
      },
      'conflicts'
    ],
    ['blocked by branch protection', { mergeStateStatus: 'blocked' }, 'blocked'],
    ['behind its base', { mergeStateStatus: 'behind' }, 'blocked'],
    ['draft', { isDraft: true, mergeStateStatus: 'draft' }, 'draft'],
    ['draft outranks conflicts', { isDraft: true, mergeability: 'conflicting' }, 'draft'],
    ['merged', { state: 'merged', mergedAt: FETCHED_AT, mergeStateStatus: 'unknown' }, 'merged'],
    ['closed', { state: 'closed', closedAt: FETCHED_AT, isDraft: true }, 'closed'],
    [
      'GitHub still computing',
      { mergeability: 'unknown', mergeStateStatus: 'unknown' },
      'checking'
    ],
    ['unknown state but mergeable', { mergeStateStatus: 'unknown' }, 'ready']
  ])('%s → %s', (_name, overrides, expected) => {
    expect(pullRequestMergeStatus(detail(overrides))).toBe(expected)
  })

  it('labels every status the way the header reads it', () => {
    expect(PULL_REQUEST_MERGE_STATUS_LABEL).toEqual({
      ready: 'Ready to merge',
      checks_running: 'Checks running',
      checks_failing: 'Checks failing',
      conflicts: 'Merge conflicts',
      blocked: 'Blocked',
      draft: 'Draft',
      merged: 'Merged',
      closed: 'Closed',
      checking: 'Checking mergeability'
    })
  })
})

describe('pullRequestHeaderView', () => {
  const ok = (
    branch: string | null,
    pullRequest: PullRequestDetail | null
  ): CurrentPullRequestResponse => ({
    ok: true,
    branch,
    repository: 'acme/web',
    pullRequest,
    fetchedAt: FETCHED_AT
  })
  const failed = (
    kind: Extract<CurrentPullRequestResponse, { ok: false }>['error']['kind'],
    branch: string | null = 'feat/header'
  ): CurrentPullRequestResponse => ({ ok: false, branch, error: { kind, message: `${kind}!` } })

  it('waits for the first answer', () => {
    expect(pullRequestHeaderView({ response: null, loadError: null })).toEqual({ kind: 'loading' })
  })

  it("shows the branch's pull request with its merge status", () => {
    const pullRequest = detail()
    expect(
      pullRequestHeaderView({ response: ok('feat/header', pullRequest), loadError: null })
    ).toEqual({ kind: 'pull_request', branch: 'feat/header', pullRequest, status: 'ready' })
  })

  it('shows the branch name when it has no pull request, and says when HEAD is detached', () => {
    expect(pullRequestHeaderView({ response: ok('feat/header', null), loadError: null })).toEqual({
      kind: 'no_pull_request',
      branch: 'feat/header'
    })
    expect(pullRequestHeaderView({ response: ok(null, null), loadError: null })).toEqual({
      kind: 'no_pull_request',
      branch: null
    })
  })

  it.each([
    ['not_a_repository', 'not_a_repository', 'Not a git repository'],
    ['no_github_remote', 'no_github_remote', 'No GitHub remote'],
    ['auth_required', 'signed_out', 'Sign in to GitHub to see pull requests'],
    ['auth_invalid', 'signed_out', 'Sign in to GitHub to see pull requests']
  ] as const)('says plainly why there is no pull request: %s', (kind, reason, title) => {
    expect(pullRequestHeaderView({ response: failed(kind), loadError: null })).toEqual({
      kind: 'notice',
      reason,
      title,
      branch: 'feat/header'
    })
  })

  it("keeps main's message for any other failure, and a failed call's message", () => {
    expect(pullRequestHeaderView({ response: failed('rate_limited'), loadError: null })).toEqual({
      kind: 'notice',
      reason: 'error',
      title: 'rate_limited!',
      branch: 'feat/header'
    })
    expect(pullRequestHeaderView({ response: null, loadError: 'No bridge.' })).toEqual({
      kind: 'notice',
      reason: 'error',
      title: 'No bridge.',
      branch: null
    })
  })
})
