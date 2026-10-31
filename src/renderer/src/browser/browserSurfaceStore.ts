// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Where each project's browser is shown. The browser host lives outside the
 * router and keeps one `<webview>` per project opened in this window; a
 * project page's `BrowserSurfaceSlot` leases the project's surface and
 * presents its measured rect, and the host positions the guest over it.
 *
 * A lease is owned: when a route change mounts the next slot before the
 * previous one unmounts, the newer slot owns the surface and the older
 * slot's presents and release do nothing. Releasing hides the guest (it
 * keeps its last rect, so a hidden page keeps its size).
 *
 * `generations` counts remounts: bumping it mounts a fresh `<webview>` for
 * the project (crash recovery). A removed project is forgotten.
 *
 * Upstream: `browserSurfaceStore` of t3code
 * (`apps/web/src/browser/browserSurfaceStore.ts`), keyed by project instead
 * of tab, without content fitting or background activity.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useProjectsStore, watchRemovedProjects } from '@renderer/projectsStore'
import { sameSurfaceRect, type SurfaceRect } from './hostedWebviewStyle.logic'

export interface BrowserSurface {
  /** The owning slot's last rect; `null` until one was presented. */
  readonly rect: SurfaceRect | null
  /** A slot shows the guest now. */
  readonly visible: boolean
}

export interface BrowserSurfaceStoreState {
  /** Projects whose browser was opened in this window, in opening order. */
  readonly openedProjectIds: readonly string[]
  readonly surfaces: Readonly<Record<string, BrowserSurface>>
  readonly generations: Readonly<Record<string, number>>
  /** Makes `owner` the project's slot (opening the project), hidden until it presents. */
  claim: (projectId: string, owner: symbol) => void
  /** Presents the owner's rect; `false` when `owner` no longer owns the surface. */
  present: (projectId: string, owner: symbol, rect: SurfaceRect, visible: boolean) => boolean
  /** Hides the surface when `owner` still owns it. */
  release: (projectId: string, owner: symbol) => void
  /** Mounts a fresh `<webview>` for the project. */
  remount: (projectId: string) => void
  /** Drops a removed project's browser. */
  forget: (projectId: string) => void
  /** Drops every browser but the active workspace's (`null`: drops them all). */
  retainOnly: (projectId: string | null) => void
}

export interface BrowserSurfaceLease {
  /** `false` once the lease was released or a newer slot took over. */
  readonly present: (rect: SurfaceRect, visible: boolean) => boolean
  readonly release: () => void
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const next = { ...record }
  delete next[key]
  return next
}

export function createBrowserSurfaceStore(): UseBoundStore<StoreApi<BrowserSurfaceStoreState>> {
  /** Not state: nothing renders from who owns a surface. */
  const owners = new Map<string, symbol>()

  return create<BrowserSurfaceStoreState>()((set, get) => ({
    openedProjectIds: [],
    surfaces: {},
    generations: {},

    claim: (projectId, owner) => {
      owners.set(projectId, owner)
      set((state) => ({
        openedProjectIds: state.openedProjectIds.includes(projectId)
          ? state.openedProjectIds
          : [...state.openedProjectIds, projectId],
        surfaces: {
          ...state.surfaces,
          [projectId]: { rect: state.surfaces[projectId]?.rect ?? null, visible: false }
        }
      }))
    },

    present: (projectId, owner, rect, visible) => {
      if (owners.get(projectId) !== owner) return false
      set((state) => {
        const current = state.surfaces[projectId]
        if (current && current.visible === visible && sameSurfaceRect(current.rect, rect)) {
          return state
        }
        return { surfaces: { ...state.surfaces, [projectId]: { rect, visible } } }
      })
      return true
    },

    release: (projectId, owner) => {
      if (owners.get(projectId) !== owner) return
      owners.delete(projectId)
      set((state) => {
        const current = state.surfaces[projectId]
        if (!current?.visible) return state
        return { surfaces: { ...state.surfaces, [projectId]: { ...current, visible: false } } }
      })
    },

    remount: (projectId) =>
      set((state) => ({
        generations: {
          ...state.generations,
          [projectId]: (state.generations[projectId] ?? 0) + 1
        }
      })),

    forget: (projectId) => {
      owners.delete(projectId)
      set((state) => ({
        openedProjectIds: state.openedProjectIds.filter((id) => id !== projectId),
        surfaces: without(state.surfaces, projectId),
        generations: without(state.generations, projectId)
      }))
    },

    retainOnly: (projectId) => {
      for (const opened of get().openedProjectIds) {
        if (opened !== projectId) get().forget(opened)
      }
    }
  }))
}

/** Leases the project's surface for one slot (opening its browser). */
export function acquireBrowserSurface(
  store: StoreApi<BrowserSurfaceStoreState>,
  projectId: string
): BrowserSurfaceLease {
  const owner = Symbol(`browser-surface:${projectId}`)
  let released = false
  store.getState().claim(projectId, owner)
  return {
    present: (rect, visible) =>
      !released && store.getState().present(projectId, owner, rect, visible),
    release: () => {
      if (released) return
      released = true
      store.getState().release(projectId, owner)
    }
  }
}

export const useBrowserSurfaceStore = createBrowserSurfaceStore()

watchRemovedProjects(useProjectsStore, (projectId) =>
  useBrowserSurfaceStore.getState().forget(projectId)
)

// Only the active workspace keeps a browser: leaving one unmounts its page.
useActiveWorkspaceStore.subscribe((state, previous) => {
  if (state.activeProjectId !== previous.activeProjectId) {
    useBrowserSurfaceStore.getState().retainOnly(state.activeProjectId)
  }
})
