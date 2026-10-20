// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Right-panel visibility and the active surface kind.
 *
 * Upstream keeps an ordered set of surfaces per chat thread. dbrowser has one
 * workspace-level panel for now, so the store holds whether it is open and
 * which kind of surface it shows; per-project surfaces arrive with the
 * preview, terminal and pull-request phases.
 */
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

export const RIGHT_PANEL_KINDS = ['preview', 'terminal', 'pull-request'] as const
export type RightPanelKind = (typeof RIGHT_PANEL_KINDS)[number]

export const RIGHT_PANEL_STORAGE_KEY = 'dbrowser:right-panel-state:v1'
const RIGHT_PANEL_STORAGE_VERSION = 1

export interface RightPanelState {
  isOpen: boolean
  /** The surface the panel shows, kept while it is hidden so reopening restores it. */
  activeKind: RightPanelKind | null
}

interface RightPanelStoreState extends RightPanelState {
  open: (kind: RightPanelKind) => void
  close: () => void
  toggle: (kind: RightPanelKind) => void
  /** Shows or hides the panel without choosing a surface. */
  toggleVisibility: () => void
}

function isRightPanelKind(value: unknown): value is RightPanelKind {
  return typeof value === 'string' && (RIGHT_PANEL_KINDS as readonly string[]).includes(value)
}

export const useRightPanelStore = create<RightPanelStoreState>()(
  persist(
    (set, get) => ({
      isOpen: false,
      activeKind: null,
      open: (kind) => set({ isOpen: true, activeKind: kind }),
      close: () => {
        if (!get().isOpen) return
        set({ isOpen: false })
      },
      toggle: (kind) => {
        const { isOpen, activeKind } = get()
        if (isOpen && activeKind === kind) {
          set({ isOpen: false })
          return
        }
        set({ isOpen: true, activeKind: kind })
      },
      toggleVisibility: () => set({ isOpen: !get().isOpen })
    }),
    {
      name: RIGHT_PANEL_STORAGE_KEY,
      version: RIGHT_PANEL_STORAGE_VERSION,
      storage: createJSONStorage(() => localStorage),
      partialize: (state): RightPanelState => ({
        isOpen: state.isOpen,
        activeKind: state.activeKind
      }),
      merge: (persisted, current) => {
        const value = (persisted ?? {}) as Partial<Record<keyof RightPanelState, unknown>>
        return {
          ...current,
          isOpen: value.isOpen === true,
          activeKind: isRightPanelKind(value.activeKind) ? value.activeKind : null
        }
      }
    }
  )
)

export function selectActiveRightPanel(state: RightPanelState): RightPanelKind | null {
  return state.isOpen ? state.activeKind : null
}
