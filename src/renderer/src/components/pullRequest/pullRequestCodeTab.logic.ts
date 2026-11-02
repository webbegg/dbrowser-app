/**
 * The Code tab's rules, apart from its markup: GitHub's files as the items the
 * diff viewer renders, in reading order (`orderDiffFiles`), each with the
 * counts and paths GitHub reported and, for a file with no lines to show, why.
 * A file without hunks (binary, withheld as too large, a mode change, a pure
 * rename) still gets an item, so it keeps its header and its place in the tree.
 */
import type { ChangeTypes, FileDiffMetadata } from '@pierre/diffs'

import type {
  PullRequestDiff,
  PullRequestDiffFile,
  PullRequestDiffFileStatus
} from '@shared/contracts'
import { getRenderablePatch } from '../../lib/diffRendering'
import { diffFileTreeEntries, type DiffFileTreeEntry } from '../diffs/diffFileTree.logic'
import { orderDiffFiles } from './pullRequestFileOrder.logic'

/** Why a file shows no lines. */
export type CodeTabFileNotice =
  'binary' | 'patch_missing' | 'mode_changed' | 'no_line_changes' | 'unreadable'

export interface CodeTabFile {
  /** Unique within the diff; a type change lists one path twice. */
  readonly id: string
  readonly path: string
  readonly previousPath: string | null
  readonly status: PullRequestDiffFileStatus
  /** GitHub's counts, which hold even when the hunks were withheld. */
  readonly additions: number
  readonly deletions: number
  readonly notice: CodeTabFileNotice | null
  readonly fileDiff: FileDiffMetadata
}

const NOTICE_TEXT: Readonly<Record<CodeTabFileNotice, string>> = {
  binary: 'Binary file not shown.',
  patch_missing: 'GitHub left this file’s changes out because they are too large.',
  mode_changed: 'Only the file mode changed.',
  no_line_changes: 'No lines changed.',
  unreadable: 'This file’s changes could not be read.'
}

export function codeTabFileNoticeText(notice: CodeTabFileNotice): string {
  return NOTICE_TEXT[notice]
}

const STATUS_LABEL: Readonly<Partial<Record<PullRequestDiffFileStatus, string>>> = {
  added: 'Added',
  removed: 'Deleted',
  renamed: 'Renamed',
  copied: 'Copied',
  changed: 'Mode changed',
  unchanged: 'Unchanged'
}

/** A word for how the file changed; none for an ordinary modification. */
export function codeTabStatusLabel(status: PullRequestDiffFileStatus): string | null {
  return STATUS_LABEL[status] ?? null
}

function changeType(file: PullRequestDiffFile): ChangeTypes {
  switch (file.status) {
    case 'added':
      return 'new'
    case 'removed':
      return 'deleted'
    case 'renamed':
    case 'copied':
      return file.previousPath === null ? 'change' : 'rename-pure'
    default:
      return 'change'
  }
}

/** A header with no lines, for a file GitHub gave no hunks for. */
function emptyFileDiff(file: PullRequestDiffFile, cacheKey: string): FileDiffMetadata {
  return {
    name: file.path,
    ...(file.previousPath === null ? {} : { prevName: file.previousPath }),
    type: changeType(file),
    hunks: [],
    additionLines: [],
    deletionLines: [],
    splitLineCount: 0,
    unifiedLineCount: 0,
    isPartial: true,
    cacheKey
  }
}

function noticeWithoutPatch(file: PullRequestDiffFile): CodeTabFileNotice {
  if (file.binary) return 'binary'
  if (file.patchMissing) return 'patch_missing'
  return file.status === 'changed' ? 'mode_changed' : 'no_line_changes'
}

/**
 * One file as a viewer item: its patch parsed, or a header with the notice
 * that says why it has no lines. The right panel's local changes reuse it
 * for a single file, so both render the same way.
 */
export function toCodeTabFile(file: PullRequestDiffFile, id: string, scope: string): CodeTabFile {
  const base = {
    id,
    path: file.path,
    previousPath: file.previousPath,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions
  }
  if (file.patch === null) {
    return {
      ...base,
      notice: noticeWithoutPatch(file),
      fileDiff: emptyFileDiff(file, `${scope}:${id}:empty`)
    }
  }
  const parsed = getRenderablePatch(file.patch, scope)
  const first = parsed?.kind === 'files' ? parsed.files[0] : undefined
  if (first === undefined) {
    return { ...base, notice: 'unreadable', fileDiff: emptyFileDiff(file, `${scope}:${id}:raw`) }
  }
  // GitHub's names and status are the ones the host knows the file by; the
  // parser's come from a header the files fallback had to write itself.
  const reported = changeType(file)
  const fileDiff: FileDiffMetadata = {
    ...first,
    name: file.path,
    type:
      reported === 'rename-pure' && first.hunks.length > 0
        ? 'rename-changed'
        : reported === 'change'
          ? first.type
          : reported
  }
  if (file.previousPath === null) delete fileDiff.prevName
  else fileDiff.prevName = file.previousPath
  return { ...base, notice: null, fileDiff }
}

/**
 * The diff's files as viewer items, in reading order. `scope` keys the
 * viewer's parse and highlight caches, so it names the pull request, its head
 * and anything else the rendering depends on (the theme).
 */
export function buildCodeTabFiles(
  diff: PullRequestDiff,
  scope: string
): ReadonlyArray<CodeTabFile> {
  const seen = new Map<string, number>()
  const files = diff.files.map((file) => {
    const count = seen.get(file.path) ?? 0
    seen.set(file.path, count + 1)
    return toCodeTabFile(file, count === 0 ? file.path : `${file.path}\u0000${count}`, scope)
  })
  // The order ranks paths; both halves of a type change keep their own order.
  const rank = new Map(
    orderDiffFiles(files.map((file) => file.fileDiff)).map((fileDiff, index) => [
      fileDiff.name,
      index
    ])
  )
  return files.toSorted((left, right) => (rank.get(left.path) ?? 0) - (rank.get(right.path) ?? 0))
}

/** The tree's entries, one per path, in the same reading order. */
export function codeTabTreeEntries(
  files: ReadonlyArray<CodeTabFile>
): ReadonlyArray<DiffFileTreeEntry> {
  return diffFileTreeEntries(files.map((file) => file.fileDiff))
}

/** What to say when GitHub listed only some of the files; null when it listed them all. */
export function codeTabTruncatedNotice(diff: PullRequestDiff): string | null {
  if (!diff.truncated) return null
  return `GitHub lists ${diff.files.length.toLocaleString('en-US')} of ${diff.changedFiles.toLocaleString('en-US')} changed files here. The rest are on GitHub.`
}
