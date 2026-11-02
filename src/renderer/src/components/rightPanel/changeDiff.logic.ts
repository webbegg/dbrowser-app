/**
 * What the right panel shows for one opened changed file: its diff as the
 * diff viewer's item, or why there is none. The patch is main's unified-diff
 * section for the file, the same shape a pull request diff file carries, so
 * it goes through the pull request Code tab's own per-file adapter and the
 * two surfaces render a file the same way.
 */
import type { FileDiffMetadata } from '@pierre/diffs'

import type { PullRequestDiffFileStatus } from '@shared/contracts'
import type { LocalChangeStatus, LocalFilePatchResponse } from '@shared/contracts/localChanges'
import { codeTabFileNoticeText, toCodeTabFile } from '../pullRequest/pullRequestCodeTab.logic'

/** Main's answer for the file, or why the call itself failed. */
export interface LocalFilePatchAnswer {
  readonly response: LocalFilePatchResponse | null
  readonly loadError: string | null
}

export type ChangeDiffView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'notice'; readonly text: string }
  | { readonly kind: 'diff'; readonly fileDiff: FileDiffMetadata; readonly version: number }

const PULL_REQUEST_STATUS: Readonly<Record<LocalChangeStatus, PullRequestDiffFileStatus>> = {
  added: 'added',
  modified: 'modified',
  deleted: 'removed',
  renamed: 'renamed'
}

export const BINARY_FILE_NOTICE = 'Binary file not shown.'
export const TOO_LARGE_NOTICE = 'This file’s changes are too large to show here.'

/**
 * The opened file's body. `scope` keys the viewer's parse and highlight
 * caches (the project and the theme); the read's time is added to it, so a
 * newer read of the same file is parsed again.
 */
export function changeDiffView(answer: LocalFilePatchAnswer, scope: string): ChangeDiffView {
  if (answer.loadError !== null) return { kind: 'error', message: answer.loadError }
  const { response } = answer
  if (response === null) return { kind: 'loading' }
  if (!response.ok) return { kind: 'error', message: response.error.message }
  if (response.binary) return { kind: 'notice', text: BINARY_FILE_NOTICE }
  if (response.tooLarge) return { kind: 'notice', text: TOO_LARGE_NOTICE }
  const file = toCodeTabFile(
    {
      path: response.path,
      previousPath: response.previousPath,
      status: PULL_REQUEST_STATUS[response.status],
      additions: 0,
      deletions: 0,
      patch: response.patch,
      binary: false,
      patchMissing: false
    },
    response.path,
    `${scope}:${response.fetchedAt}`
  )
  if (file.notice !== null) return { kind: 'notice', text: codeTabFileNoticeText(file.notice) }
  return { kind: 'diff', fileDiff: file.fileDiff, version: Date.parse(response.fetchedAt) || 0 }
}
