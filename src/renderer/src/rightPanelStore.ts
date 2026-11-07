// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Right-panel layout, per project.
 *
 * Upstream keeps an ordered set of surfaces per chat thread. dbrowser keys
 * the panel by project and stacks fixed regions, so each project remembers
 * whether its panel is open, its file tab, its bottom tab, the bottom
 * panel's height, whether it is collapsed, whether Changes shows a list
 * or a tree and how wide the panel is; the pure transitions live in
 * `rightPanelStore.logic.ts`. Pages that are not a project have no panel.
 *
 * Every way of opening the panel brings it to the front of the window's
 * panels (`workspaceLayoutStore`), and toggling a panel that is open but
 * hidden for lack of room brings it forward instead of closing it.
 *
 * Kept in localStorage. v3 replaced the single active tab of v2 (and the
 * global v1 panel before it) with the layout; older payloads are discarded,
 * so those projects start from the defaults. A removed project's entry is
 * dropped.
 */
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

import { useProjectsStore, watchRemovedProjects } from './projectsStore'
import {
  closeRightPanel,
  decodePersistedRightPanel,
  forgetRightPanelProject,
  MAX_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  openRightPanelBottomTab,
  projectRightPanel,
  rightPanelWidth,
  selectRightPanelBottomTab,
  selectRightPanelFileTab,
  setRightPanelBottomHeight,
  setRightPanelChangesView,
  setRightPanelWidth,
  toggleRightPanel,
  toggleRightPanelBottomCollapsed,
  type ProjectRightPanel,
  type RightPanelBottomTab,
  type RightPanelByProject,
  type RightPanelChangesView,
  type RightPanelFileTab
} from './rightPanelStore.logic'
import {
  isPanelHiddenForSpace,
  registerWorkspacePanel,
  useWorkspaceLayoutStore
} from './workspaceLayoutStore'

export {
  RIGHT_PANEL_BOTTOM_TABS,
  RIGHT_PANEL_FILE_TABS,
  type ProjectRightPanel,
  type RightPanelBottomTab,
  type RightPanelChangesView,
  type RightPanelFileTab
} from './rightPanelStore.logic'

export const RIGHT_PANEL_STORAGE_KEY = 'dbrowser:right-panel-state:v3'
const RIGHT_PANEL_STORAGE_VERSION = 3
/** Where the older panels were kept (the global v1, then one active tab per project); removed on load. */
export const LEGACY_RIGHT_PANEL_STORAGE_KEYS = [
  'dbrowser:right-panel-state:v1',
  'dbrowser:right-panel-state:v2'
] as const

export interface RightPanelState {
  readonly byProjectId: RightPanelByProject
}

interface RightPanelStoreState extends RightPanelState {
  /** Shows the project's panel on its last layout, or hides it. */
  toggle: (projectId: string) => void
  close: (projectId: string) => void
  /** Shows the project's panel on a bottom tab, expanding the bottom panel. */
  openBottomTab: (projectId: string, tab: RightPanelBottomTab) => void
  selectFileTab: (projectId: string, tab: RightPanelFileTab) => void
  selectBottomTab: (projectId: string, tab: RightPanelBottomTab) => void
  setBottomHeight: (projectId: string, height: number) => void
  toggleBottomCollapsed: (projectId: string) => void
  /** The list/tree toggle: how the project's Changes tab lays out its files. */
  setChangesView: (projectId: string, view: RightPanelChangesView) => void
  /** Saves the width the user dragged the project's panel to (clamped). */
  setWidth: (projectId: string, width: number) => void
  /** Drops a removed project's panel. */
  forgetProject: (projectId: string) => void
}

for (const key of LEGACY_RIGHT_PANEL_STORAGE_KEYS) {
  try {
    globalThis.localStorage?.removeItem(key)
  } catch {
    // Storage may be unavailable (private mode); the stale entry is harmless.
  }
}

export const useRightPanelStore = create<RightPanelStoreState>()(
  persist(
    (set, get) => {
      const update = (next: RightPanelByProject): void => {
        if (next !== get().byProjectId) set({ byProjectId: next })
      }
      return {
        byProjectId: {},
        toggle: (projectId) => {
          const opening = !projectRightPanel(get().byProjectId, projectId).isOpen
          // Open but hidden for room: bring it forward, do not close it.
          if (!opening && isPanelHiddenForSpace('right', projectId)) {
            useWorkspaceLayoutStore.getState().bringToFront('right')
            return
          }
          if (opening) useWorkspaceLayoutStore.getState().bringToFront('right')
          update(toggleRightPanel(get().byProjectId, projectId))
        },
        close: (projectId) => update(closeRightPanel(get().byProjectId, projectId)),
        openBottomTab: (projectId, tab) => {
          useWorkspaceLayoutStore.getState().bringToFront('right')
          update(openRightPanelBottomTab(get().byProjectId, projectId, tab))
        },
        selectFileTab: (projectId, tab) =>
          update(selectRightPanelFileTab(get().byProjectId, projectId, tab)),
        selectBottomTab: (projectId, tab) =>
          update(selectRightPanelBottomTab(get().byProjectId, projectId, tab)),
        setBottomHeight: (projectId, height) =>
          update(setRightPanelBottomHeight(get().byProjectId, projectId, height)),
        toggleBottomCollapsed: (projectId) =>
          update(toggleRightPanelBottomCollapsed(get().byProjectId, projectId)),
        setChangesView: (projectId, view) =>
          update(setRightPanelChangesView(get().byProjectId, projectId, view)),
        setWidth: (projectId, width) =>
          update(setRightPanelWidth(get().byProjectId, projectId, width)),
        forgetProject: (projectId) => update(forgetRightPanelProject(get().byProjectId, projectId))
      }
    },
    {
      name: RIGHT_PANEL_STORAGE_KEY,
      version: RIGHT_PANEL_STORAGE_VERSION,
      storage: createJSONStorage(() => localStorage),
      partialize: (state): RightPanelState => ({ byProjectId: state.byProjectId }),
      // No earlier version was ever stored under this key; read anything older as nothing.
      migrate: () => ({ byProjectId: {} }),
      merge: (persisted, current) => ({
        ...current,
        byProjectId: decodePersistedRightPanel(persisted)
      })
    }
  )
)

watchRemovedProjects(useProjectsStore, (projectId) =>
  useRightPanelStore.getState().forgetProject(projectId)
)

// The panel takes room only on the page that mounts it.
registerWorkspacePanel('right', (projectId) => {
  const layout = projectRightPanel(useRightPanelStore.getState().byProjectId, projectId)
  return {
    open: layout.isOpen && useWorkspaceLayoutStore.getState().rightProjectId === projectId,
    width: rightPanelWidth(layout),
    minWidth: MIN_RIGHT_PANEL_WIDTH,
    maxWidth: MAX_RIGHT_PANEL_WIDTH
  }
})

export function selectProjectRightPanel(
  state: RightPanelState,
  projectId: string
): ProjectRightPanel {
  return projectRightPanel(state.byProjectId, projectId)
}
