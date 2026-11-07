import { type KeyboardEvent, type PointerEvent, useLayoutEffect, useRef } from 'react'

import { useResizeDrag } from '@renderer/hooks/useResizeDrag'
import type { WorkspacePanelId } from '@renderer/workspaceLayout.logic'
import { maxRenderableWidth, useWorkspaceLayoutStore } from '@renderer/workspaceLayoutStore'

const KEYBOARD_RESIZE_STEP = 24

interface PanelEdgeResizeOptions {
  panel: WorkspacePanelId
  projectId: string
  /** The edge the separator sits on: the agent's right edge, the right panel's left edge. */
  edge: 'left' | 'right'
  /** The width shown, which the fit may have shrunk below `storedWidth`. */
  width: number
  storedWidth: number
  minWidth: number
  maxWidth: number
  clamp: (width: number) => number
  save: (width: number) => void
}

export interface PanelEdgeResize<T extends HTMLElement> {
  /** The widest the panel can reach in this window: its maximum, or the room the browser leaves. */
  reachableMaxWidth: number
  handleProps: {
    onPointerDown: (event: PointerEvent<T>) => void
    onPointerMove: (event: PointerEvent<T>) => void
    onPointerUp: (event: PointerEvent<T>) => void
    onPointerCancel: (event: PointerEvent<T>) => void
    onLostPointerCapture: (event: PointerEvent<T>) => void
    onKeyDown: (event: KeyboardEvent<T>) => void
  }
}

/**
 * Drag (or arrow keys) on a side panel's edge resizes it from the width shown.
 * Only a real resize (a drag that moved, an arrow key) brings the panel to the
 * front and saves; a click does neither. A width the room caps never lowers the
 * stored one: a panel shrunk for space keeps what it stored until the user
 * narrows it.
 */
export function usePanelEdgeResize<T extends HTMLElement>({
  panel,
  projectId,
  edge,
  width,
  storedWidth,
  minWidth,
  maxWidth,
  clamp,
  save
}: PanelEdgeResizeOptions): PanelEdgeResize<T> {
  // A drag outlives the render that started it and saves as it goes: read the width stored now.
  const stored = useRef(storedWidth)
  useLayoutEffect(() => {
    stored.current = storedWidth
  }, [storedWidth])

  const room = (): number =>
    Math.min(maxWidth, Math.max(minWidth, maxRenderableWidth(panel, projectId)))

  /** Resizes toward `next` from `from`, the width shown when the gesture began; returns what it leaves. */
  const apply = (from: number, next: number): number => {
    useWorkspaceLayoutStore.getState().bringToFront(panel)
    const capped = Math.min(clamp(next), room())
    if (capped < from || capped > stored.current) save(capped)
    return capped
  }

  const { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture } =
    useResizeDrag<T>(
      () => ({ width, edge, resize: (next) => apply(width, next), finish: () => undefined }),
      projectId
    )

  const wideningKey = edge === 'left' ? 'ArrowLeft' : 'ArrowRight'
  const narrowingKey = edge === 'left' ? 'ArrowRight' : 'ArrowLeft'

  return {
    reachableMaxWidth: room(),
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onLostPointerCapture,
      onKeyDown: (event) => {
        if (event.key !== wideningKey && event.key !== narrowingKey) return
        event.preventDefault()
        const step = event.key === wideningKey ? KEYBOARD_RESIZE_STEP : -KEYBOARD_RESIZE_STEP
        apply(width, width + step)
      }
    }
  }
}
