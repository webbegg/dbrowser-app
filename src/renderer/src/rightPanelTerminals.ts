/**
 * The project's terminals live on the right panel's Terminal tab. These
 * actions tie the two stores together: the panel's layout
 * (`rightPanelStore`) decides what shows, the terminal store owns the tabs
 * and their sessions.
 */
import { isRightPanelBottomTabShown } from './rightPanelStore.logic'
import { selectProjectRightPanel, useRightPanelStore } from './rightPanelStore'
import { useTerminalStore } from './terminalStore'
import { isPanelHiddenForSpace, useWorkspaceLayoutStore } from './workspaceLayoutStore'

/** Opens a new terminal and shows it on the Terminal tab (the panel's **+**). */
export function openNewTerminal(projectId: string): void {
  useTerminalStore.getState().newTerminal(projectId)
  useRightPanelStore.getState().openBottomTab(projectId, 'terminal')
}

/**
 * Shows the project's terminals: the panel opens on the Terminal tab, and a
 * project without any terminal starts its first one.
 */
export function showTerminals(projectId: string): void {
  useRightPanelStore.getState().openBottomTab(projectId, 'terminal')
  useTerminalStore.getState().ensureTerminal(projectId)
}

/**
 * The terminal toggle: hides the panel when it shows the Terminal tab, else
 * shows the terminals. A panel on the Terminal tab that is hidden for lack of
 * room is brought forward instead.
 */
export function toggleTerminals(projectId: string): void {
  const layout = selectProjectRightPanel(useRightPanelStore.getState(), projectId)
  if (isRightPanelBottomTabShown(layout, 'terminal')) {
    if (isPanelHiddenForSpace('right', projectId)) {
      useWorkspaceLayoutStore.getState().bringToFront('right')
      return
    }
    useRightPanelStore.getState().close(projectId)
    return
  }
  showTerminals(projectId)
}
