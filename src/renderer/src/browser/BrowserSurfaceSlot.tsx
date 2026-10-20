// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The place on a project page where its browser shows. The slot leases the
 * project's surface and presents its rect in window coordinates, measured on
 * every resize of the slot or of the sidebar gap (a sidebar toggle moves the
 * column), on window resizes and on scrolls; the browser host positions the
 * project's `<webview>` over it. `visible: false` (an overlay covers the
 * slot) hides the guest without unmounting it, and so does unmounting the
 * slot.
 *
 * Upstream: `BrowserSurfaceSlot` of t3code
 * (`apps/web/src/browser/BrowserSurfaceSlot.tsx`), without corner radius,
 * z-index or content fitting.
 */
import { useLayoutEffect, useRef } from 'react'

import { observeResize } from '@renderer/lib/observeResize'
import { acquireBrowserSurface, useBrowserSurfaceStore } from './browserSurfaceStore'
import { surfaceRectOf } from './hostedWebviewStyle.logic'

export function BrowserSurfaceSlot({
  projectId,
  visible,
  className
}: {
  projectId: string
  visible: boolean
  className?: string
}): React.JSX.Element {
  const elementRef = useRef<HTMLDivElement | null>(null)
  const visibleRef = useRef(visible)
  const updateRef = useRef<(() => void) | null>(null)

  useLayoutEffect(() => {
    const element = elementRef.current
    if (!element) return
    const lease = acquireBrowserSurface(useBrowserSurfaceStore, projectId)
    const update = (): void => {
      const rect = element.getBoundingClientRect()
      lease.present(surfaceRectOf(rect), visibleRef.current && rect.width > 0 && rect.height > 0)
    }
    updateRef.current = update
    update()
    const observed: Element[] = [element, ...document.querySelectorAll('[data-slot="sidebar-gap"]')]
    const stopObserving = observeResize(observed, update)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      stopObserving()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      if (updateRef.current === update) updateRef.current = null
      lease.release()
    }
  }, [projectId])

  useLayoutEffect(() => {
    visibleRef.current = visible
    updateRef.current?.()
  }, [visible])

  return <div ref={elementRef} className={className} data-browser-surface-slot={projectId} />
}
