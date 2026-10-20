// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Right-panel visibility and active tab, per project.
 *
 * Upstream keeps an ordered set of surfaces per chat thread. dbrowser keys
 * the panel by project and has one tab per kind (`environment` for now), so
 * each project remembers whether its panel is open and which tab it shows;
 * the pure transitions live in `rightPanelStore.logic.ts`. Pages that are not
 * a project have no panel.
 *
 * Kept in localStorage. v2 replaced the global v1 panel (placeholder kinds,
 * no project), which is discarded; a removed project's entry is dropped.
 */
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

import { useProjectsStore, watchRemovedProjects } from './projectsStore'
import {
  closeRightPanel,
  decodePersistedRightPanel,
  forgetRightPanelProject,
  openRightPanel,
  projectRightPanel,
  toggleRightPanel,
  type ProjectRightPanel,
  type RightPanelByProject,
  type RightPanelKind
} from './rightPanelStore.logic'

export {
  DEFAULT_RIGHT_PANEL_KIND,
  RIGHT_PANEL_KINDS,
  type ProjectRightPanel,
  type RightPanelKind
} from './rightPanelStore.logic'

export const RIGHT_PANEL_STORAGE_KEY = 'dbrowser:right-panel-state:v2'
const RIGHT_PANEL_STORAGE_VERSION = 2
/** Where the global v1 panel was kept; removed on load. */
export const LEGACY_RIGHT_PANEL_STORAGE_KEY = 'dbrowser:right-panel-state:v1'

export interface RightPanelState {
  readonly byProjectId: RightPanelByProject
}

interface RightPanelStoreState extends RightPanelState {
  open: (projectId: string, kind: RightPanelKind) => void
  close: (projectId: string) => void
  /** Shows the project's panel on its last tab, or hides it. */
  toggle: (projectId: string) => void
  /** Drops a removed project's panel. */
  forgetProject: (projectId: string) => void
}

try {
  globalThis.localStorage?.removeItem(LEGACY_RIGHT_PANEL_STORAGE_KEY)
} catch {
  // Storage may be unavailable (private mode); the stale entry is harmless.
}

export const useRightPanelStore = create<RightPanelStoreState>()(
  persist(
    (set, get) => {
      const update = (next: RightPanelByProject): void => {
        if (next !== get().byProjectId) set({ byProjectId: next })
      }
      return {
        byProjectId: {},
        open: (projectId, kind) => update(openRightPanel(get().byProjectId, projectId, kind)),
        close: (projectId) => update(closeRightPanel(get().byProjectId, projectId)),
        toggle: (projectId) => update(toggleRightPanel(get().byProjectId, projectId)),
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

export function selectProjectRightPanel(
  state: RightPanelState,
  projectId: string
): ProjectRightPanel {
  return projectRightPanel(state.byProjectId, projectId)
}

/** The tab the project's panel shows, or `null` while it is hidden or off a project page. */
export function selectActiveRightPanel(
  state: RightPanelState,
  projectId: string | null
): RightPanelKind | null {
  if (projectId === null) return null
  const panel = projectRightPanel(state.byProjectId, projectId)
  return panel.isOpen ? panel.activeKind : null
}
