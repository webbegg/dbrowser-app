// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Floating "X%" pill in the top-right corner of a project's page whenever its
 * zoom changes, fading out after a short pause. While it shows, a click
 * resets the zoom. The first value is not shown, so mounting does not flash
 * 100%.
 *
 * The browser host renders it inside the `<webview>`'s wrapper: the guest is
 * stacked above the project page, so only a sibling of the guest can float
 * over it.
 *
 * Upstream: `ZoomIndicator` of t3code
 * (`apps/web/src/components/preview/ZoomIndicator.tsx`), plus the click to
 * reset.
 */
import { useEffect, useRef, useState } from 'react'

import { cn } from '@renderer/lib/utils'
import { previewZoomPercent } from '@renderer/previewStore.logic'

const HIDE_AFTER_MS = 1500
const ZOOM_EPSILON = 0.001

export function ZoomIndicator({
  zoomFactor,
  onReset
}: {
  /** Current zoom factor (1.0 = 100%); changes drive the transient indicator. */
  zoomFactor: number
  onReset: () => void
}): React.JSX.Element {
  const [visible, setVisible] = useState(false)
  const lastFactorRef = useRef(zoomFactor)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    if (Math.abs(lastFactorRef.current - zoomFactor) < ZOOM_EPSILON) return
    lastFactorRef.current = zoomFactor
    setVisible(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setVisible(false)
      timerRef.current = null
    }, HIDE_AFTER_MS)
  }, [zoomFactor])

  // Cleared on unmount only: a change too small to show keeps the pending hide.
  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    []
  )

  const percent = previewZoomPercent(zoomFactor)

  return (
    <button
      type="button"
      aria-hidden={!visible}
      aria-label={`Zoom ${percent}, reset zoom`}
      title="Reset zoom"
      tabIndex={-1}
      onClick={onReset}
      className={cn(
        'absolute top-3 right-3 z-20 select-none rounded-full border border-border/70 bg-popover/95 px-2.5 py-1 text-xs font-medium tabular-nums text-foreground shadow-md/10 backdrop-blur transition-all duration-200 ease-out',
        visible
          ? 'pointer-events-auto translate-y-0 cursor-pointer opacity-100'
          : 'pointer-events-none -translate-y-1 opacity-0'
      )}
    >
      {percent}
    </button>
  )
}
