/**
 * App-wide shortcuts that are not owned by a mounted surface: the right panel,
 * settings and, on a project page, the terminal drawer. The palette and
 * sidebar handle their own shortcuts.
 */
import { useNavigate, useParams } from '@tanstack/react-router'
import { useEffect } from 'react'

import { DEFAULT_RESOLVED_KEYBINDINGS, resolveShortcutCommand } from '@shared/keybindings'
import { isCommandPaletteOpen } from '@renderer/commandPaletteBus'
import { useRightPanelStore } from '@renderer/rightPanelStore'
import { useTerminalStore } from '@renderer/terminalStore'

export function GlobalShortcuts(): null {
  const navigate = useNavigate()
  const projectId = useParams({
    strict: false,
    select: (params) => params.projectId ?? null
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isCommandPaletteOpen()) return
      const command = resolveShortcutCommand(event, DEFAULT_RESOLVED_KEYBINDINGS)
      if (command === 'terminal.toggle') {
        // The drawer belongs to the project page; elsewhere the chord does nothing.
        if (projectId === null) return
        event.preventDefault()
        useTerminalStore.getState().toggleDrawer(projectId)
      } else if (command === 'rightPanel.toggle') {
        event.preventDefault()
        useRightPanelStore.getState().toggleVisibility()
      } else if (command === 'settings.open') {
        event.preventDefault()
        void navigate({ to: '/settings' })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate, projectId])

  return null
}
