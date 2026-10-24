// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Where a review being written sits in the Code tab, apart from its markup:
 * the line (or range) a selection in the viewer stands for, and the pending
 * comments and the open composer pinned beside the review threads. Upstream
 * collapses every selection to its last line; GitHub takes a range on one
 * side within one hunk, so such a range is kept and anything wider falls back
 * to its last line.
 */
import type { FileDiffMetadata, SelectedLineRange } from '@pierre/diffs'

import type { PullRequestDiffSide } from '@shared/contracts/pullRequestReviewThreads'
import type { PendingReviewComment, ReviewCommentAnchor } from '../../hooks/usePullRequestReview'
import type { ReviewThreadAnnotation } from './pullRequestReviewThreads.logic'

/** The hunk holding `line` on `side`, or -1 when no hunk does. */
function hunkIndexOf(file: FileDiffMetadata, side: PullRequestDiffSide, line: number): number {
  return file.hunks.findIndex((hunk) =>
    side === 'left'
      ? line >= hunk.deletionStart && line < hunk.deletionStart + hunk.deletionCount
      : line >= hunk.additionStart && line < hunk.additionStart + hunk.additionCount
  )
}

/** The line or range a selection stands for; null when its last line is not in the diff. */
export function reviewCommentAnchor(
  file: { readonly path: string; readonly fileDiff: FileDiffMetadata },
  range: SelectedLineRange
): ReviewCommentAnchor | null {
  const endSide = range.endSide ?? range.side ?? 'additions'
  const startSide = range.side ?? endSide
  const side: PullRequestDiffSide = endSide === 'deletions' ? 'left' : 'right'
  const end = hunkIndexOf(file.fileDiff, side, range.end)
  if (end < 0) return null
  if (startSide === endSide && range.start !== range.end) {
    const first = Math.min(range.start, range.end)
    const last = Math.max(range.start, range.end)
    if (
      hunkIndexOf(file.fileDiff, side, first) === end &&
      hunkIndexOf(file.fileDiff, side, last) === end
    ) {
      return { path: file.path, side, line: last, startLine: first }
    }
  }
  return { path: file.path, side, line: range.end }
}

/** `path:line`, or `path:start–end` for a range. */
export function reviewAnchorLabel(anchor: ReviewCommentAnchor): string {
  return anchor.startLine !== undefined && anchor.startLine < anchor.line
    ? `${anchor.path}:${anchor.startLine}–${anchor.line}`
    : `${anchor.path}:${anchor.line}`
}

function fileFor<F extends { readonly path: string; readonly fileDiff: FileDiffMetadata }>(
  files: ReadonlyArray<F>,
  anchor: ReviewCommentAnchor
): F | undefined {
  return files.find(
    (file) => file.path === anchor.path && hunkIndexOf(file.fileDiff, anchor.side, anchor.line) >= 0
  )
}

/**
 * The thread annotations with the pending comments and the composer added at
 * their lines: beside a thread on the same line, or as an annotation of their
 * own. A pending comment the diff has no line for is listed apart.
 */
export function placePendingReview(
  files: ReadonlyArray<{
    readonly id: string
    readonly path: string
    readonly fileDiff: FileDiffMetadata
  }>,
  threadAnnotations: ReadonlyMap<string, ReadonlyArray<ReviewThreadAnnotation>>,
  pending: ReadonlyArray<PendingReviewComment>,
  composer: ReviewCommentAnchor | null
): {
  readonly annotations: ReadonlyMap<string, ReviewThreadAnnotation[]>
  readonly unplaced: ReadonlyArray<PendingReviewComment>
} {
  const annotations = new Map<string, ReviewThreadAnnotation[]>()
  for (const [fileId, list] of threadAnnotations) annotations.set(fileId, [...list])
  const unplaced: PendingReviewComment[] = []
  /** Changes the annotation at the anchor's line, adding one when the line has none. */
  const update = (
    fileId: string,
    anchor: ReviewCommentAnchor,
    change: (group: ReviewThreadAnnotation['metadata']) => ReviewThreadAnnotation['metadata']
  ): void => {
    const list = annotations.get(fileId) ?? []
    annotations.set(fileId, list)
    const side: ReviewThreadAnnotation['side'] = anchor.side === 'left' ? 'deletions' : 'additions'
    const index = list.findIndex(
      (annotation) => annotation.side === side && annotation.lineNumber === anchor.line
    )
    const current =
      index >= 0 ? list[index]! : { side, lineNumber: anchor.line, metadata: { threads: [] } }
    const next = { ...current, metadata: change(current.metadata) }
    if (index >= 0) list[index] = next
    else list.push(next)
  }
  for (const comment of pending) {
    const file = fileFor(files, comment)
    if (file === undefined) unplaced.push(comment)
    else
      update(file.id, comment, (group) => ({
        ...group,
        pending: [...(group.pending ?? []), comment]
      }))
  }
  const composerFile = composer === null ? undefined : fileFor(files, composer)
  if (composer !== null && composerFile !== undefined) {
    update(composerFile.id, composer, (group) => ({ ...group, composer: true }))
  }
  return { annotations, unplaced }
}
