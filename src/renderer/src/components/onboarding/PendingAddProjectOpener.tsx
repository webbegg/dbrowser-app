import { useEffect } from 'react'

import { openCommandPalette } from '@renderer/commandPaletteBus'
import { consumePendingAddProject } from '@renderer/onboarding/pendingAddProject'

/**
 * Opens the command palette on the add-project view when the welcome wizard
 * finished with "Add project". Render it after `<CommandPalette>` so the
 * palette's bus subscription exists before this effect runs.
 */
export function PendingAddProjectOpener(): null {
  useEffect(() => {
    if (!consumePendingAddProject()) return
    // Defer one task so the palette is subscribed even if effects reorder.
    const timer = window.setTimeout(() => openCommandPalette({ open: 'add-project' }), 0)
    return () => window.clearTimeout(timer)
  }, [])
  return null
}
