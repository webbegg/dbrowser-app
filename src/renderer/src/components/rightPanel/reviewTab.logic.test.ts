import { describe, expect, it } from 'vitest'

import type { LocalChangesResponse } from '@shared/contracts/localChanges'
import { EMPTY_LOCAL_CHANGES } from '@renderer/localChangesStore'
import { reviewTabView } from './reviewTab.logic'

const CHANGES: LocalChangesResponse = {
  ok: true,
  branch: 'feat/header',
  defaultBranch: 'main',
  defaultBranchRef: 'origin/main',
  mergeBase: '0123456789abcdef0123456789abcdef01234567',
  files: [
    {
      path: 'src/app.ts',
      previousPath: null,
      status: 'modified',
      additions: 1,
      deletions: 0,
      binary: false
    }
  ],
  fetchedAt: '2026-11-02T00:00:00.000Z'
}

describe('reviewTabView', () => {
  it('is ready with the default branch and the short merge-base once the changes are known', () => {
    expect(reviewTabView({ ...EMPTY_LOCAL_CHANGES, response: CHANGES })).toEqual({
      kind: 'ready',
      base: {
        branch: 'feat/header',
        defaultBranch: 'main',
        defaultBranchRef: 'origin/main',
        mergeBase: '0123456789abcdef0123456789abcdef01234567'
      },
      shortMergeBase: '0123456',
      fileCount: 1
    })
  })

  it('waits while the first read is in flight', () => {
    expect(reviewTabView({ ...EMPTY_LOCAL_CHANGES, loading: true })).toEqual({
      kind: 'unavailable',
      reason: 'Reading changes…'
    })
  })

  it("says why there is nothing to review: no changes, main's error, or a failed call", () => {
    expect(reviewTabView({ ...EMPTY_LOCAL_CHANGES, response: { ...CHANGES, files: [] } })).toEqual({
      kind: 'unavailable',
      reason: 'No changes against main to review.'
    })
    expect(
      reviewTabView({
        ...EMPTY_LOCAL_CHANGES,
        response: {
          ok: false,
          error: { kind: 'not_a_repository', message: 'Not a git repository.' }
        }
      })
    ).toEqual({ kind: 'unavailable', reason: 'Not a git repository.' })
    expect(reviewTabView({ ...EMPTY_LOCAL_CHANGES, loadError: 'IPC failed.' })).toEqual({
      kind: 'unavailable',
      reason: 'IPC failed.'
    })
  })

  it('offers no review before the first commit, when there is no branch to review against', () => {
    const unborn: LocalChangesResponse = {
      ...CHANGES,
      branch: 'master',
      defaultBranch: '',
      defaultBranchRef: '',
      mergeBase: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
      noCommits: true
    }
    expect(reviewTabView({ ...EMPTY_LOCAL_CHANGES, response: unborn })).toEqual({
      kind: 'unavailable',
      reason: 'No commits yet: commit once to review changes against it.'
    })
  })
})
