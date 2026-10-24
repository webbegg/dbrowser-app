// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Where the review threads go in the Code tab, apart from its markup. A
 * thread is pinned to its line only when that line falls inside a hunk the
 * viewer draws; one that does not (outdated, outside the hunks, a file with
 * no lines or not in the list) is listed apart rather than lost between the
 * two. Ported from the upstream Code tab's placement (`placedThreadIds`,
 * `isLineInFileDiff`) and annotation grouping.
 */
import type { DiffLineAnnotation, FileDiffMetadata } from '@pierre/diffs'

import type {
  PullRequestDiffSide,
  PullRequestReviewThread
} from '@shared/contracts/pullRequestReviewThreads'
import type { PendingReviewComment } from '../../hooks/usePullRequestReview'

/**
 * Everything pinned to one line of one side: its threads, the reader's
 * pending comments (`pullRequestReview.logic`) and whether the comment being
 * written opens there.
 */
export interface ReviewThreadGroup {
  readonly threads: ReadonlyArray<PullRequestReviewThread>
  readonly pending?: ReadonlyArray<PendingReviewComment>
  readonly composer?: boolean
}

export type ReviewThreadAnnotation = DiffLineAnnotation<ReviewThreadGroup>

export interface PlacedReviewThreads {
  /** Per file id, the annotations its diff carries. */
  readonly annotations: ReadonlyMap<string, ReviewThreadAnnotation[]>
  /** Threads the diff on screen has no line for, in GitHub's order. */
  readonly unplaced: ReadonlyArray<PullRequestReviewThread>
  /** Per path, how many conversations there are and how many are still open. */
  readonly counts: ReadonlyMap<string, { readonly total: number; readonly unresolved: number }>
}

/** The line is inside one of the file's hunks on that side. */
export function isLineInFileDiff(
  file: FileDiffMetadata,
  side: PullRequestDiffSide,
  line: number
): boolean {
  return file.hunks.some((hunk) =>
    side === 'left'
      ? line >= hunk.deletionStart && line < hunk.deletionStart + hunk.deletionCount
      : line >= hunk.additionStart && line < hunk.additionStart + hunk.additionCount
  )
}

export function placeReviewThreads(
  files: ReadonlyArray<{
    readonly id: string
    readonly path: string
    readonly fileDiff: FileDiffMetadata
  }>,
  threads: ReadonlyArray<PullRequestReviewThread>
): PlacedReviewThreads {
  const groups = new Map<
    string,
    Map<string, { side: PullRequestDiffSide; line: number; threads: PullRequestReviewThread[] }>
  >()
  const unplaced: PullRequestReviewThread[] = []
  const counts = new Map<string, { total: number; unresolved: number }>()
  for (const thread of threads) {
    const count = counts.get(thread.path) ?? { total: 0, unresolved: 0 }
    count.total += 1
    if (!thread.isResolved) count.unresolved += 1
    counts.set(thread.path, count)

    const line = thread.line
    const file =
      line === null
        ? undefined
        : files.find(
            (candidate) =>
              candidate.path === thread.path &&
              isLineInFileDiff(candidate.fileDiff, thread.side, line)
          )
    if (file === undefined || line === null) {
      unplaced.push(thread)
      continue
    }
    const byLine = groups.get(file.id) ?? new Map()
    groups.set(file.id, byLine)
    const key = `${thread.side}:${line}`
    const group = byLine.get(key) ?? { side: thread.side, line, threads: [] }
    byLine.set(key, group)
    group.threads.push(thread)
  }
  const annotations = new Map<string, ReviewThreadAnnotation[]>()
  for (const [fileId, byLine] of groups) {
    annotations.set(
      fileId,
      [...byLine.values()].map((group) => ({
        side: group.side === 'left' ? ('deletions' as const) : ('additions' as const),
        lineNumber: group.line,
        metadata: { threads: group.threads }
      }))
    )
  }
  for (const path of [...counts.keys()]) {
    if (!files.some((file) => file.path === path)) counts.delete(path)
  }
  return { annotations, unplaced, counts }
}

/** 32-bit FNV-1a, enough to tell one rendering of a file's threads from another. */
function fnv1a32(text: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * The viewer redraws an item only when its version changes, so everything a
 * thread card shows is part of the version of the file it sits in.
 */
export function reviewThreadsVersion(threads: ReadonlyArray<PullRequestReviewThread>): number {
  return fnv1a32(
    JSON.stringify(
      threads.map((thread) => [
        thread.id,
        thread.path,
        thread.side,
        thread.line,
        thread.startLine,
        thread.originalLine,
        thread.isResolved,
        thread.isOutdated,
        thread.viewerCanReply,
        thread.viewerCanResolve,
        thread.viewerCanUnresolve,
        thread.commentCount,
        thread.comments.map((comment) => [
          comment.id,
          comment.author?.login ?? null,
          comment.createdAt,
          comment.body
        ])
      ])
    )
  )
}

/**
 * One file item's version: the diff it shows (`scope` names the pull request
 * and its head), whether it is folded, where each of its threads sits and
 * what it shows, its pending comments and whether the composer is open there.
 * The viewer keeps a reused item's old `fileDiff` and annotations until this
 * changes.
 */
export function reviewItemVersion(
  scope: string,
  collapsed: boolean,
  annotations: ReadonlyArray<ReviewThreadAnnotation>
): number {
  return fnv1a32(
    JSON.stringify([
      scope,
      collapsed,
      annotations.map((annotation) => [
        annotation.side,
        annotation.lineNumber,
        reviewThreadsVersion(annotation.metadata.threads),
        (annotation.metadata.pending ?? []).map((comment) => [
          comment.id,
          comment.startLine ?? null,
          comment.body
        ]),
        annotation.metadata.composer === true
      ])
    ])
  )
}

/** `path:line`, `path:start–end` for a range, or the line it was written on once outdated. */
export function reviewThreadLocation(thread: PullRequestReviewThread): string {
  if (thread.line === null) {
    return thread.originalLine === null
      ? `${thread.path} (outdated)`
      : `${thread.path}:${thread.originalLine} (outdated)`
  }
  return thread.startLine !== null && thread.startLine < thread.line
    ? `${thread.path}:${thread.startLine}–${thread.line}`
    : `${thread.path}:${thread.line}`
}
