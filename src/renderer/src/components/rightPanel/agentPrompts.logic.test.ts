import { describe, expect, it } from 'vitest'

import type { LocalChangesResponse } from '@shared/contracts/localChanges'
import { createPullRequestBase, createPullRequestPrompt, reviewPrompt } from './agentPrompts.logic'

const BASE = {
  branch: 'feat/header',
  defaultBranch: 'main',
  defaultBranchRef: 'origin/main',
  mergeBase: '0123456789abcdef0123456789abcdef01234567'
}

describe('createPullRequestBase', () => {
  const changes: LocalChangesResponse = {
    ok: true,
    ...BASE,
    files: [],
    fetchedAt: '2026-11-07T00:00:00.000Z'
  }

  it('uses the local changes read for the same branch', () => {
    expect(createPullRequestBase(changes, 'feat/header')).toBe(changes)
  })

  it('names no base for another branch, an unknown or failed read, or no commits yet', () => {
    expect(createPullRequestBase(changes, 'other')).toBeNull()
    expect(createPullRequestBase(null, 'feat/header')).toBeNull()
    expect(
      createPullRequestBase(
        { ok: false, error: { kind: 'no_default_branch', message: 'No default branch.' } },
        'feat/header'
      )
    ).toBeNull()
    expect(
      createPullRequestBase(
        { ...changes, defaultBranch: '', defaultBranchRef: '', noCommits: true },
        'feat/header'
      )
    ).toBeNull()
  })
})

describe('reviewPrompt', () => {
  it('asks for a review of the diff against the merge-base with the default branch', () => {
    expect(reviewPrompt(BASE)).toBe(
      'Review the changes on branch `feat/header` against the default branch `main`. ' +
        'The diff base is the merge-base `0123456789abcdef0123456789abcdef01234567` of HEAD and `origin/main`: ' +
        'read the changes with `git diff 0123456789abcdef0123456789abcdef01234567` (committed and uncommitted work) ' +
        'and `git status --short` (untracked files). ' +
        'Report bugs, risks and suggested fixes, grouped by file with line references. Do not modify any files.'
    )
  })

  it('names the checked-out commit when HEAD is detached', () => {
    expect(reviewPrompt({ ...BASE, branch: null })).toMatch(
      /^Review the changes on the checked-out commit against the default branch `main`\./
    )
  })
})

describe('createPullRequestPrompt', () => {
  it('asks to open a pull request into the default branch, naming the merge-base', () => {
    expect(createPullRequestPrompt('feat/header', BASE)).toBe(
      'Create a GitHub pull request for branch `feat/header` into the default branch `main`. ' +
        'Commit any uncommitted changes with a descriptive message, push the branch to origin, ' +
        'then open the pull request with `gh pr create --base main`, with a title and description ' +
        'that summarize the changes since the merge-base `0123456789abcdef0123456789abcdef01234567`. ' +
        'Reply with the pull request URL.'
    )
  })

  it("falls back to the repository's default branch while the local changes are unknown", () => {
    expect(createPullRequestPrompt('feat/header', null)).toBe(
      "Create a GitHub pull request for branch `feat/header` into the repository's default branch. " +
        'Commit any uncommitted changes with a descriptive message, push the branch to origin, ' +
        'then open the pull request with `gh pr create`, with a title and description ' +
        'that summarize the changes on the branch. ' +
        'Reply with the pull request URL.'
    )
  })
})
