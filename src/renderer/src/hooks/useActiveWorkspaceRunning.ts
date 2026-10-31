import { useEffect, useState } from 'react'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'

/** How often the rail asks main whether the active workspace runs something. */
const RUNNING_POLL_MS = 5000

/**
 * Whether the active workspace runs busy work (a dev server, a terminal
 * running a command, an agent driving the browser), so leaving it would stop
 * work. Main decides, through the same preview a switch reads.
 */
export function useActiveWorkspaceRunning(): boolean {
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)
  const previewSwitch = useActiveWorkspaceStore((state) => state.previewSwitch)
  const [reading, setReading] = useState<{ projectId: string; running: boolean } | null>(null)

  useEffect(() => {
    if (activeProjectId === null) return
    let cancelled = false
    const read = (): void => {
      previewSwitch(null).then(
        (preview) => {
          if (cancelled) return
          setReading({ projectId: activeProjectId, running: (preview?.blockers.length ?? 0) > 0 })
        },
        (cause: unknown) => console.error('Could not read what the workspace runs.', cause)
      )
    }
    read()
    const timer = window.setInterval(read, RUNNING_POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [activeProjectId, previewSwitch])

  return reading !== null && reading.projectId === activeProjectId && reading.running
}
