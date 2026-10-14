/**
 * App-wide shortcuts that are not owned by a mounted surface: the right panel
 * and settings. The palette and sidebar handle their own shortcuts.
 */
import { useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'

import { DEFAULT_RESOLVED_KEYBINDINGS, resolveShortcutCommand } from '@shared/keybindings'
import { isCommandPaletteOpen } from '@renderer/commandPaletteBus'
import { useRightPanelStore } from '@renderer/rightPanelStore'

export function GlobalShortcuts(): null {
  const navigate = useNavigate()

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isCommandPaletteOpen()) return
      const command = resolveShortcutCommand(event, DEFAULT_RESOLVED_KEYBINDINGS)
      if (command === 'rightPanel.toggle') {
        event.preventDefault()
        useRightPanelStore.getState().toggleVisibility()
      } else if (command === 'settings.open') {
        event.preventDefault()
        void navigate({ to: '/settings' })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate])

  return null
}
