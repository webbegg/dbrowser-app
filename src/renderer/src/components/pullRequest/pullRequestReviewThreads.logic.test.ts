import type { FileDiffMetadata, Hunk } from '@pierre/diffs'
import { describe, expect, it } from 'vitest'

import type { PullRequestReviewThread } from '@shared/contracts/pullRequestReviewThreads'
import {
  isLineInFileDiff,
  placeReviewThreads,
  reviewThreadLocation,
  reviewThreadsVersion
} from './pullRequestReviewThreads.logic'

function hunk(patch: Partial<Hunk>): Hunk {
  return {
    collapsedBefore: 0,
    additionStart: 1,
    additionCount: 0,
    additionLines: 0,
    additionLineIndex: 0,
    deletionStart: 1,
    deletionCount: 0,
    deletionLines: 0,
    deletionLineIndex: 0,
    ...patch
  } as Hunk
}

function fileDiff(name: string, hunks: Hunk[]): FileDiffMetadata {
  return { name, hunks } as unknown as FileDiffMetadata
}

function thread(patch: Partial<PullRequestReviewThread> & { id: string }): PullRequestReviewThread {
  return {
    path: 'src/app.ts',
    line: 12,
    startLine: null,
    originalLine: 12,
    side: 'right',
    isResolved: false,
    isOutdated: false,
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: true,
    comments: [
      {
        id: `${patch.id}_c`,
        author: null,
        body: 'Hm.',
        createdAt: '2026-10-20T00:00:00Z',
        url: null
      }
    ],
    commentCount: 1,
    ...patch
  }
}

// New lines 10–19 and old lines 30–34 are in the diff.
const APP = fileDiff('src/app.ts', [
  hunk({ additionStart: 10, additionCount: 10, deletionStart: 30, deletionCount: 5 })
])
const FILES = [
  { id: 'app', path: 'src/app.ts', fileDiff: APP },
  { id: 'lib', path: 'src/lib.ts', fileDiff: fileDiff('src/lib.ts', []) }
]

describe('isLineInFileDiff', () => {
  it('counts only lines inside a hunk, on the side asked for', () => {
    expect(isLineInFileDiff(APP, 'right', 10)).toBe(true)
    expect(isLineInFileDiff(APP, 'right', 19)).toBe(true)
    expect(isLineInFileDiff(APP, 'right', 20)).toBe(false)
    expect(isLineInFileDiff(APP, 'right', 9)).toBe(false)
    expect(isLineInFileDiff(APP, 'left', 34)).toBe(true)
    expect(isLineInFileDiff(APP, 'left', 12)).toBe(false)
  })
})

describe('placeReviewThreads', () => {
  it('pins threads to their line, one annotation per line and side, and lists the rest', () => {
    const placed = placeReviewThreads(FILES, [
      thread({ id: 'a' }),
      thread({ id: 'b' }),
      thread({ id: 'left', side: 'left', line: 31 }),
      thread({ id: 'outdated', line: null, isOutdated: true }),
      thread({ id: 'off-hunk', line: 40 }),
      thread({ id: 'no-hunks', path: 'src/lib.ts', line: 3 }),
      thread({ id: 'other-file', path: 'docs/readme.md', line: 1 })
    ])
    expect(placed.annotations.get('app')).toEqual([
      {
        side: 'additions',
        lineNumber: 12,
        metadata: {
          threads: [expect.objectContaining({ id: 'a' }), expect.objectContaining({ id: 'b' })]
        }
      },
      {
        side: 'deletions',
        lineNumber: 31,
        metadata: { threads: [expect.objectContaining({ id: 'left' })] }
      }
    ])
    expect(placed.annotations.has('lib')).toBe(false)
    expect(placed.unplaced.map((entry) => entry.id)).toEqual([
      'outdated',
      'off-hunk',
      'no-hunks',
      'other-file'
    ])
  })

  it('counts each file’s conversations, and how many are still open', () => {
    const placed = placeReviewThreads(FILES, [
      thread({ id: 'a' }),
      thread({ id: 'b', isResolved: true }),
      thread({ id: 'c', line: null, isOutdated: true })
    ])
    expect(placed.counts.get('src/app.ts')).toEqual({ total: 3, unresolved: 2 })
    expect(placed.counts.has('src/lib.ts')).toBe(false)
  })
})

describe('reviewThreadsVersion', () => {
  it('changes when anything a card shows changes, and only then', () => {
    const base = [thread({ id: 'a' })]
    const version = reviewThreadsVersion(base)
    expect(reviewThreadsVersion([thread({ id: 'a' })])).toBe(version)
    for (const changed of [
      [thread({ id: 'a', isResolved: true })],
      [thread({ id: 'a', viewerCanReply: false })],
      [thread({ id: 'a', commentCount: 2 })],
      [
        thread({
          id: 'a',
          comments: [
            { id: 'a_c', author: null, body: 'Hm!', createdAt: '2026-10-20T00:00:00Z', url: null }
          ]
        })
      ],
      [thread({ id: 'a' }), thread({ id: 'b' })]
    ]) {
      expect(reviewThreadsVersion(changed)).not.toBe(version)
    }
    expect(reviewThreadsVersion([])).toBe(reviewThreadsVersion([]))
  })
})

describe('reviewThreadLocation', () => {
  it('names the file and line, a range, or the line it was written on when outdated', () => {
    expect(reviewThreadLocation(thread({ id: 'a' }))).toBe('src/app.ts:12')
    expect(reviewThreadLocation(thread({ id: 'a', startLine: 10 }))).toBe('src/app.ts:10–12')
    expect(reviewThreadLocation(thread({ id: 'a', startLine: 12 }))).toBe('src/app.ts:12')
    expect(
      reviewThreadLocation(thread({ id: 'a', line: null, originalLine: 7, isOutdated: true }))
    ).toBe('src/app.ts:7 (outdated)')
    expect(
      reviewThreadLocation(thread({ id: 'a', line: null, originalLine: null, isOutdated: true }))
    ).toBe('src/app.ts (outdated)')
  })
})
