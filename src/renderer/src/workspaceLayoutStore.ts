/**
 * Which of the agent panel and the right panel was opened last (the one "in
 * front"), and what the fit of the two needs from outside React.
 *
 * Both panels share the width the rail and the browser leave them (see
 * `workspaceLayout.logic`). When they do not both fit, the panel opened
 * earlier gives way, so the stores of both panels call `bringToFront` on
 * every way of opening, and ask `isPanelHiddenForSpace` before a toggle
 * closes: a panel that is open but hidden is brought forward instead.
 *
 * This module sits below both panel stores, which register a reader of their
 * own state (`registerWorkspacePanel`) instead of being imported here. Not
 * persisted: a relaunch starts with nothing in front.
 */
import { create } from 'zustand'

import {
  fitWorkspacePanels,
  type WorkspaceFit,
  type WorkspacePanelFitInput,
  type WorkspacePanelId
} from './workspaceLayout.logic'

export interface WorkspacePanelReading extends WorkspacePanelFitInput {
  /** The widest the panel can be dragged. */
  readonly maxWidth: number
}

const CLOSED_READING: WorkspacePanelReading = { open: false, width: 0, minWidth: 0, maxWidth: 0 }

type PanelReader = (projectId: string) => WorkspacePanelReading

const readers: Partial<Record<WorkspacePanelId, PanelReader>> = {}

/** A panel store tells how its panel stands for a project: open, stored width and bounds. */
export function registerWorkspacePanel(panel: WorkspacePanelId, reader: PanelReader): void {
  readers[panel] = reader
}

interface WorkspaceLayoutState {
  /** The panel opened most recently; `null` until one is. */
  readonly front: WorkspacePanelId | null
  /**
   * The project whose right panel the page mounts (set by the panel itself);
   * `null` on pages without one, where it takes no room.
   */
  readonly rightProjectId: string | null
  bringToFront: (panel: WorkspacePanelId) => void
  setRightProjectId: (projectId: string | null) => void
}

export const useWorkspaceLayoutStore = create<WorkspaceLayoutState>()((set, get) => ({
  front: null,
  rightProjectId: null,
  bringToFront: (panel) => {
    if (get().front !== panel) set({ front: panel })
  },
  setRightProjectId: (projectId) => {
    if (get().rightProjectId !== projectId) set({ rightProjectId: projectId })
  }
}))

/** The window's width now; unbounded without a window. */
export function currentWindowWidth(): number {
  return typeof window === 'undefined' ? Number.POSITIVE_INFINITY : window.innerWidth
}

function read(panel: WorkspacePanelId, projectId: string): WorkspacePanelReading {
  return readers[panel]?.(projectId) ?? CLOSED_READING
}

function widthOf(fit: WorkspaceFit, panel: WorkspacePanelId): number | null {
  return panel === 'agent' ? fit.agentWidth : fit.rightWidth
}

/** The widths to render for `projectId`'s panels in the window as it is now. */
export function readWorkspaceFit(projectId: string): WorkspaceFit {
  return fitWorkspacePanels({
    windowWidth: currentWindowWidth(),
    front: useWorkspaceLayoutStore.getState().front,
    agent: read('agent', projectId),
    right: read('right', projectId)
  })
}

/** Whether the panel is open but not rendered, for lack of room. */
export function isPanelHiddenForSpace(panel: WorkspacePanelId, projectId: string): boolean {
  return read(panel, projectId).open && widthOf(readWorkspaceFit(projectId), panel) === null
}

/**
 * The widest `panel` can render: wide as the window allows with the panel
 * in front, the other one giving way to its minimum (or hidden).
 */
export function maxRenderableWidth(panel: WorkspacePanelId, projectId: string): number {
  const own = read(panel, projectId)
  const stretched = { open: true, width: own.maxWidth, minWidth: own.minWidth }
  const fit = fitWorkspacePanels({
    windowWidth: currentWindowWidth(),
    front: panel,
    agent: panel === 'agent' ? stretched : read('agent', projectId),
    right: panel === 'right' ? stretched : read('right', projectId)
  })
  return widthOf(fit, panel) ?? own.minWidth
}
