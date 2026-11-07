import { describe, expect, it } from 'vitest'

import type { LocalChangesResponse } from '@shared/contracts/localChanges'
import { EMPTY_LOCAL_CHANGES } from '@renderer/localChangesStore'
import { changesCount, changesView } from './changesTab.logic'

const UNBORN: LocalChangesResponse = {
  ok: true,
  branch: 'master',
  defaultBranch: '',
  defaultBranchRef: '',
  mergeBase: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
  noCommits: true,
  files: [],
  fetchedAt: '2026-11-07T00:00:00.000Z'
}

const FILE = {
  path: 'src/app.ts',
  previousPath: null,
  status: 'added',
  additions: 1,
  deletions: 0,
  binary: false
} as const

describe('changesView with no commits yet', () => {
  it('titles an empty repository "No commits yet", not a branch comparison', () => {
    const view = changesView({ ...EMPTY_LOCAL_CHANGES, response: UNBORN })

    expect(view).toMatchObject({ kind: 'empty', title: 'No commits yet' })
    expect(JSON.stringify(view)).not.toContain('matches')
  })

  it('lists the files when there are any', () => {
    const entry = { ...EMPTY_LOCAL_CHANGES, response: { ...UNBORN, files: [FILE] } }

    expect(changesView(entry)).toEqual({ kind: 'files' })
    expect(changesCount(entry)).toBe(1)
  })

  it('still says a repository with commits matches its default branch', () => {
    const response = { ...UNBORN, noCommits: undefined, defaultBranch: 'main' }

    expect(changesView({ ...EMPTY_LOCAL_CHANGES, response })).toEqual({
      kind: 'empty',
      title: 'No changes',
      description: 'This branch matches main.'
    })
  })
})
