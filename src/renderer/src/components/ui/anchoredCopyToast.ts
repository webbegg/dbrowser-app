// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import type { RefObject } from 'react'
import { anchoredToastManager } from './toast'

export const ANCHORED_COPY_TOAST_TIMEOUT_MS = 1000

export function showAnchoredCopySuccessToast(ref: RefObject<HTMLButtonElement | null>) {
  if (!ref.current) return
  anchoredToastManager.add({
    data: {
      tooltipStyle: true
    },
    positionerProps: {
      anchor: ref.current
    },
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
    title: 'Copied!'
  })
}

export function showAnchoredCopyErrorToast(ref: RefObject<HTMLButtonElement | null>, error: Error) {
  if (!ref.current) return
  anchoredToastManager.add({
    data: {
      tooltipStyle: true
    },
    positionerProps: {
      anchor: ref.current
    },
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
    title: 'Failed to copy',
    description: error.message
  })
}
