// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * App-wide shortcuts that are not owned by a mounted surface: settings, on a
 * project page its right panel and terminal drawer, and the browser's own
 * commands (`preview.*`) while its URL bar, navigation buttons or page has
 * focus (`previewFocus`). The palette and history navigation handle
 * their own keys.
 *
 * Keys typed inside a focused page never reach this window: main resolves
 * them and forwards the command (`subscribePreviewShortcuts`), which runs
 * here, every command included, the browser's on the project whose page
 * sent it.
 *
 * Upstream: the preview command dispatch of t3code's chat route
 * (`apps/web/src/routes/_chat.tsx`) and its forwarded menu actions.
 */
import { useNavigate, useParams } from '@tanstack/react-router'
import { useEffect } from 'react'

import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  resolveShortcutCommand,
  type KeybindingCommand
} from '@shared/keybindings'
import { isCommandPaletteOpen, openCommandPalette } from '@renderer/commandPaletteBus'
import { runPreviewCommand } from '@renderer/components/browser/previewCommands'
import { subscribePreviewShortcuts } from '@renderer/previewStore'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useProjectsStore } from '@renderer/projectsStore'
import { useRightPanelStore } from '@renderer/rightPanelStore'
import { rightPanelProjectId } from '@renderer/rightPanelStore.logic'
import { useTerminalStore } from '@renderer/terminalStore'
import { isPreviewCommand, previewFocusProjectId } from './GlobalShortcuts.logic'

/**
 * Toggles the viewed project's right panel; `false` off the active
 * workspace's page (or on a project not in the list), where there is no panel.
 */
function toggleRightPanel(routeProjectId: string | null): boolean {
  const projectId = rightPanelProjectId(
    routeProjectId,
    useProjectsStore.getState().projects,
    useActiveWorkspaceStore.getState().activeProjectId
  )
  if (projectId === null) return false
  useRightPanelStore.getState().toggle(projectId)
  return true
}

export function GlobalShortcuts(): null {
  const navigate = useNavigate()
  const projectId = useParams({
    strict: false,
    select: (params) => params.projectId ?? null
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isCommandPaletteOpen()) return
      const previewProjectId = previewFocusProjectId(document.activeElement)
      const command = resolveShortcutCommand(event, DEFAULT_RESOLVED_KEYBINDINGS, {
        context: { previewFocus: previewProjectId !== null }
      })
      if (isPreviewCommand(command)) {
        if (previewProjectId === null) return
        // Also keeps the application menu's Reload and zoom off the app.
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) runPreviewCommand(previewProjectId, command)
      } else if (command === 'terminal.toggle') {
        // The drawer belongs to the project page; elsewhere the chord does nothing.
        if (projectId === null) return
        event.preventDefault()
        useTerminalStore.getState().toggleDrawer(projectId)
      } else if (command === 'rightPanel.toggle') {
        if (toggleRightPanel(projectId)) event.preventDefault()
      } else if (command === 'settings.open') {
        event.preventDefault()
        void navigate({ to: '/settings' })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate, projectId])

  useEffect(
    () =>
      subscribePreviewShortcuts((event) => {
        const command: KeybindingCommand = event.command
        if (isPreviewCommand(command)) {
          runPreviewCommand(event.projectId, command)
          return
        }
        switch (command) {
          case 'commandPalette.toggle':
            // The palette takes the keyboard from the page, so it is closed here.
            openCommandPalette()
            return
          case 'rightPanel.toggle':
            toggleRightPanel(projectId)
            return
          case 'terminal.toggle':
            if (projectId !== null) useTerminalStore.getState().toggleDrawer(projectId)
            return
          case 'settings.open':
            void navigate({ to: '/settings' })
            return
          case 'navigation.back':
            window.history.back()
            return
          case 'navigation.forward':
            window.history.forward()
            return
        }
      }),
    [navigate, projectId]
  )

  return null
}
