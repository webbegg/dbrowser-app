// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * What the clone toast shows for each clone phase, following the upstream
 * clone toast coordinator: running clones show progress with Cancel, a done
 * clone a timed success toast that opens the project, a failed or cancelled
 * clone the reason with Retry. dbrowser change: the running toast carries the
 * percent for a progress bar.
 */
import {
  projectCloneDisplayName,
  projectCloneProgressSummary,
  type ProjectCloneSnapshot
} from '@shared/contracts'

export type CloneToastActionKind = 'cancel' | 'retry' | 'open'

export interface CloneToastView {
  readonly type: 'loading' | 'success' | 'error' | 'info'
  readonly title: string
  readonly description: string
  /** Progress of the current stage while running; `null` hides the bar. */
  readonly percent: number | null
  /** Milliseconds; `0` keeps the toast until it is closed. */
  readonly timeout: number
  readonly action: { readonly kind: CloneToastActionKind; readonly label: string } | null
}

/** How long the success toast stays. */
export const CLONE_DONE_TOAST_TIMEOUT_MS = 8_000

export function describeCloneToast(clone: ProjectCloneSnapshot): CloneToastView {
  const name = projectCloneDisplayName(clone)
  switch (clone.phase) {
    case 'running':
      return {
        type: 'loading',
        title: `Cloning ${name}`,
        description: projectCloneProgressSummary(clone),
        percent: clone.percent,
        timeout: 0,
        action: { kind: 'cancel', label: 'Cancel' }
      }
    case 'done':
      return {
        type: 'success',
        title: `Cloned ${name}`,
        description: clone.destinationPath,
        percent: null,
        timeout: CLONE_DONE_TOAST_TIMEOUT_MS,
        action: clone.projectId === null ? null : { kind: 'open', label: 'Open project' }
      }
    case 'failed':
      return {
        type: 'error',
        title: `Failed to clone ${name}`,
        description: clone.error ?? 'The clone failed.',
        percent: null,
        timeout: 0,
        action: { kind: 'retry', label: 'Retry' }
      }
    case 'cancelled':
      return {
        type: 'info',
        title: `Cancelled cloning ${name}`,
        description: clone.destinationPath,
        percent: null,
        timeout: 0,
        action: { kind: 'retry', label: 'Retry' }
      }
  }
}

/** The last snapshot rendered, so an identical redraw does not touch the toast. */
export function cloneToastRenderKey(clone: ProjectCloneSnapshot): string {
  return [
    clone.phase,
    clone.stage,
    clone.percent ?? '',
    clone.detail ?? '',
    clone.error ?? '',
    clone.projectId ?? ''
  ].join(':')
}
