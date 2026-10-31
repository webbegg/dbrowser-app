// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/** Moves through the app's route history like a browser's back/forward buttons. */
import { useEffect } from 'react'

import { DEFAULT_RESOLVED_KEYBINDINGS, resolveShortcutCommand } from '@shared/keybindings'

export function NavigationHistoryShortcuts(): null {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('[data-keybinding-capture]')
      ) {
        return
      }
      const command = resolveShortcutCommand(event, DEFAULT_RESOLVED_KEYBINDINGS)
      if (command !== 'navigation.back' && command !== 'navigation.forward') return

      event.preventDefault()
      event.stopPropagation()
      if (command === 'navigation.back') window.history.back()
      else window.history.forward()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return null
}
