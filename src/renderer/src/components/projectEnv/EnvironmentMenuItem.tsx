/**
 * The project titlebar "…" menu's Environment entry: opens the project's
 * right panel on its Environment tab (already open, it switches to it).
 */
import { KeyRoundIcon } from 'lucide-react'

import { MenuItem } from '@renderer/components/ui/menu'
import { useRightPanelStore } from '@renderer/rightPanelStore'

export function EnvironmentMenuItem({ projectId }: { projectId: string }): React.JSX.Element {
  const openRightPanel = useRightPanelStore((state) => state.open)
  return (
    <MenuItem onClick={() => openRightPanel(projectId, 'environment')}>
      <KeyRoundIcon />
      Environment
    </MenuItem>
  )
}
