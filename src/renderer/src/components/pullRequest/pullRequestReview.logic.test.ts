import type { FileDiffMetadata, Hunk } from '@pierre/diffs'
import { describe, expect, it } from 'vitest'

import type { PendingReviewComment } from '../../hooks/usePullRequestReview'
import {
  placePendingReview,
  reviewAnchorLabel,
  reviewCommentAnchor
} from './pullRequestReview.logic'
import {
  placeReviewThreads,
  reviewItemVersion,
  type ReviewThreadAnnotation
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

// New lines 10–19 and 40–44, old lines 30–34, are in the diff, in two hunks.
const APP = {
  name: 'src/app.ts',
  hunks: [
    hunk({ additionStart: 10, additionCount: 10, deletionStart: 30, deletionCount: 5 }),
    hunk({ additionStart: 40, additionCount: 5, deletionStart: 60, deletionCount: 0 })
  ]
} as unknown as FileDiffMetadata
const FILE = { id: 'app', path: 'src/app.ts', fileDiff: APP }
const FILES = [
  FILE,
  {
    id: 'lib',
    path: 'src/lib.ts',
    fileDiff: { name: 'src/lib.ts', hunks: [] } as unknown as FileDiffMetadata
  }
]

function pending(id: string, patch: Partial<PendingReviewComment> = {}): PendingReviewComment {
  return { id, path: 'src/app.ts', line: 12, side: 'right', body: `Body ${id}`, ...patch }
}

describe('reviewCommentAnchor', () => {
  it('anchors one selected line on its side', () => {
    expect(reviewCommentAnchor(FILE, { start: 12, end: 12, side: 'additions' })).toEqual({
      path: 'src/app.ts',
      side: 'right',
      line: 12
    })
    expect(reviewCommentAnchor(FILE, { start: 31, end: 31, side: 'deletions' })).toEqual({
      path: 'src/app.ts',
      side: 'left',
      line: 31
    })
  })

  it('spans a range on one side from its first line, whichever way it was dragged', () => {
    const range = { path: 'src/app.ts', side: 'right', line: 15, startLine: 11 }
    expect(reviewCommentAnchor(FILE, { start: 11, end: 15, side: 'additions' })).toEqual(range)
    expect(
      reviewCommentAnchor(FILE, { start: 15, end: 11, side: 'additions', endSide: 'additions' })
    ).toEqual(range)
  })

  it('keeps the last line alone when a range crosses sides or hunks', () => {
    expect(
      reviewCommentAnchor(FILE, { start: 31, side: 'deletions', end: 12, endSide: 'additions' })
    ).toEqual({ path: 'src/app.ts', side: 'right', line: 12 })
    expect(reviewCommentAnchor(FILE, { start: 12, end: 41, side: 'additions' })).toEqual({
      path: 'src/app.ts',
      side: 'right',
      line: 41
    })
  })

  it('refuses a line outside the hunks', () => {
    expect(reviewCommentAnchor(FILE, { start: 25, end: 25, side: 'additions' })).toBeNull()
    expect(reviewCommentAnchor(FILE, { start: 12, end: 12, side: 'deletions' })).toBeNull()
  })
})

describe('reviewAnchorLabel', () => {
  it('names the line, or the range', () => {
    expect(reviewAnchorLabel({ path: 'a.ts', side: 'right', line: 4 })).toBe('a.ts:4')
    expect(reviewAnchorLabel({ path: 'a.ts', side: 'left', line: 6, startLine: 3 })).toBe(
      'a.ts:3–6'
    )
  })
})

describe('placePendingReview', () => {
  const threads = placeReviewThreads(FILES, [])

  it('pins pending comments and the open composer under their line, beside any thread', () => {
    const withThread = placeReviewThreads(FILES, [
      {
        id: 'T1',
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
        comments: [],
        commentCount: 0
      }
    ])
    const placed = placePendingReview(
      FILES,
      withThread.annotations,
      [pending('p1'), pending('p2', { line: 31, side: 'left' })],
      { path: 'src/app.ts', side: 'right', line: 15, startLine: 13 }
    )
    expect(
      placed.annotations
        .get('app')
        ?.map((annotation) => [
          annotation.side,
          annotation.lineNumber,
          annotation.metadata.threads.map((thread) => thread.id),
          (annotation.metadata.pending ?? []).map((comment) => comment.id),
          annotation.metadata.composer === true
        ])
    ).toEqual([
      ['additions', 12, ['T1'], ['p1'], false],
      ['deletions', 31, [], ['p2'], false],
      ['additions', 15, [], [], true]
    ])
    expect(placed.unplaced).toEqual([])
  })

  it('lists a pending comment the diff has no line for', () => {
    const placed = placePendingReview(
      FILES,
      threads.annotations,
      [pending('p1', { line: 25 })],
      null
    )
    expect(placed.annotations.get('app')).toBeUndefined()
    expect(placed.unplaced.map((comment) => comment.id)).toEqual(['p1'])
  })
})

describe('reviewItemVersion with pending comments', () => {
  const at = (
    comments: PendingReviewComment[],
    composer: Parameters<typeof placePendingReview>[3] = null
  ): ReviewThreadAnnotation[] =>
    placePendingReview(FILES, new Map(), comments, composer).annotations.get('app') ?? []

  it('changes when a pending comment is added, edited, moved or removed, or the composer opens', () => {
    const base = reviewItemVersion('scope', false, at([pending('p1')]))
    expect(reviewItemVersion('scope', false, at([pending('p1')]))).toBe(base)
    expect(reviewItemVersion('scope', false, at([]))).not.toBe(base)
    expect(reviewItemVersion('scope', false, at([pending('p1'), pending('p2')]))).not.toBe(base)
    expect(reviewItemVersion('scope', false, at([pending('p1', { body: 'Edited' })]))).not.toBe(
      base
    )
    expect(reviewItemVersion('scope', false, at([pending('p1', { startLine: 11 })]))).not.toBe(base)
    expect(
      reviewItemVersion(
        'scope',
        false,
        at([pending('p1')], { path: 'src/app.ts', side: 'right', line: 12 })
      )
    ).not.toBe(base)
  })
})
