// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * App-wide shortcuts that are not owned by a mounted surface: settings, on a
 * project page its right panel and the panel's Terminal tab, and the browser's own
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
import { toggleTerminals } from '@renderer/rightPanelTerminals'
import { isPreviewCommand, previewFocusProjectId } from './GlobalShortcuts.logic'

/**
 * Runs `action` on the viewed project's right panel; `false` off the active
 * workspace's page (or on a project not in the list), where there is no panel.
 */
function withRightPanel(
  routeProjectId: string | null,
  action: (projectId: string) => void
): boolean {
  const projectId = rightPanelProjectId(
    routeProjectId,
    useProjectsStore.getState().projects,
    useActiveWorkspaceStore.getState().activeProjectId
  )
  if (projectId === null) return false
  action(projectId)
  return true
}

function toggleRightPanel(projectId: string): void {
  useRightPanelStore.getState().toggle(projectId)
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
        // The terminals live in the project's right panel; elsewhere the chord does nothing.
        if (withRightPanel(projectId, toggleTerminals)) event.preventDefault()
      } else if (command === 'rightPanel.toggle') {
        if (withRightPanel(projectId, toggleRightPanel)) event.preventDefault()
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
            withRightPanel(projectId, toggleRightPanel)
            return
          case 'terminal.toggle':
            withRightPanel(projectId, toggleTerminals)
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
