import { useEffect, useState } from 'react'
import type { StoreApi, UseBoundStore } from 'zustand'

import { useActiveWorkspaceStore, type ActiveWorkspaceState } from '@renderer/activeWorkspaceStore'

/** How often the rail asks main, while the window is shown, what busy work runs. */
export const BUSY_POLL_MS = 5000

type BusyStore = UseBoundStore<StoreApi<ActiveWorkspaceState>>

/**
 * Whether the active workspace runs busy work (a dev server, a terminal
 * running a command, an agent driving the browser), so leaving it would ask
 * first. Main reads it (`readBusy`); the rail asks every few seconds while
 * the window is shown, never while it is hidden, and at once when it is
 * shown again or gets focus.
 */
export function useActiveWorkspaceBusy(store: BusyStore = useActiveWorkspaceStore): boolean {
  const activeProjectId = store((state) => state.activeProjectId)
  const readBusy = store((state) => state.readBusy)
  const [reading, setReading] = useState<{ projectId: string; busy: boolean } | null>(null)

  useEffect(() => {
    if (activeProjectId === null) return
    let cancelled = false
    let timer: number | undefined
    const read = (): void => {
      readBusy().then(
        (answer) => {
          if (cancelled || answer === null) return
          setReading({
            projectId: activeProjectId,
            busy: answer.activeProjectId === activeProjectId && answer.busy.length > 0
          })
        },
        (cause: unknown) => console.error('Could not read what the workspace runs.', cause)
      )
    }
    const stop = (): void => {
      window.clearInterval(timer)
      timer = undefined
    }
    const start = (): void => {
      stop()
      if (document.hidden) return
      read()
      timer = window.setInterval(read, BUSY_POLL_MS)
    }
    start()
    document.addEventListener('visibilitychange', start)
    window.addEventListener('focus', start)
    return () => {
      cancelled = true
      stop()
      document.removeEventListener('visibilitychange', start)
      window.removeEventListener('focus', start)
    }
  }, [activeProjectId, readBusy])

  return reading !== null && reading.projectId === activeProjectId && reading.busy
}
