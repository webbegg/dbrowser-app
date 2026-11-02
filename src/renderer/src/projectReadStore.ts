/**
 * One read per project, kept as main last answered it: the shape the right
 * panel's stores share (local changes, local git status, the current pull
 * request, the project's file list). Each store only says how to read.
 *
 * A read keeps the previous answer on screen until the next one arrives, so
 * a refresh never flashes the view away, and reads of one project never
 * overlap: a refresh asked for while one is in flight is folded into it.
 * `force` is handed to the read (the pull request store uses it to skip
 * main's short GitHub cache).
 *
 * Main's typed errors are kept as the answer; a read that rejects (or no
 * desktop bridge at all) is kept as `loadError`. A forgotten project's
 * answer is dropped when it arrives.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import { ipcErrorMessage, useProjectsStore, watchRemovedProjects } from './projectsStore'

export interface ProjectRead<Response> {
  readonly response: Response | null
  readonly loadError: string | null
  readonly loading: boolean
}

export const EMPTY_PROJECT_READ: ProjectRead<never> = {
  response: null,
  loadError: null,
  loading: false
}

export interface ProjectRefreshOptions {
  /** Asks the read to skip any cache on the way. */
  readonly force?: boolean
}

export interface ProjectReadStoreState<Response> {
  readonly byProjectId: Readonly<Record<string, ProjectRead<Response>>>
  /** Reads the project again; resolves once the answer is stored. */
  refresh: (projectId: string, options?: ProjectRefreshOptions) => Promise<void>
  forgetProject: (projectId: string) => void
}

export type ProjectReader<Response> = (
  projectId: string,
  options: { readonly force: boolean }
) => Promise<Response>

export type ProjectReadStore<Response> = UseBoundStore<StoreApi<ProjectReadStoreState<Response>>>

export function createProjectReadStore<Response>(
  read: ProjectReader<Response>
): ProjectReadStore<Response> {
  const inFlight = new Map<string, Promise<void>>()

  return create<ProjectReadStoreState<Response>>()((set, get) => {
    const update = (projectId: string, change: Partial<ProjectRead<Response>>): void =>
      set((state) => ({
        byProjectId: {
          ...state.byProjectId,
          [projectId]: { ...(state.byProjectId[projectId] ?? EMPTY_PROJECT_READ), ...change }
        }
      }))

    const readAndStore = async (projectId: string, force: boolean): Promise<void> => {
      update(projectId, { loading: true })
      try {
        const response = await read(projectId, { force })
        if (!(projectId in get().byProjectId)) return
        update(projectId, { response, loadError: null, loading: false })
      } catch (cause) {
        if (!(projectId in get().byProjectId)) return
        update(projectId, { response: null, loadError: ipcErrorMessage(cause), loading: false })
      }
    }

    return {
      byProjectId: {},
      refresh: (projectId, options) => {
        const pending = inFlight.get(projectId)
        if (pending) return pending
        const next = readAndStore(projectId, options?.force === true).finally(() =>
          inFlight.delete(projectId)
        )
        inFlight.set(projectId, next)
        return next
      },
      forgetProject: (projectId) =>
        set((state) => {
          if (!(projectId in state.byProjectId)) return state
          const byProjectId = { ...state.byProjectId }
          delete byProjectId[projectId]
          return { byProjectId }
        })
    }
  })
}

export function selectProjectRead<Response>(
  state: ProjectReadStoreState<Response>,
  projectId: string
): ProjectRead<Response> {
  return state.byProjectId[projectId] ?? EMPTY_PROJECT_READ
}

/** The preload's bridge, or nothing outside the desktop app (and in node tests). */
export function readDesktopBridge(): Partial<DesktopBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

/** Drops a project's answer when the project is removed. */
export function forgetRemovedProjects(store: {
  getState: () => { forgetProject: (projectId: string) => void }
}): void {
  watchRemovedProjects(useProjectsStore, (projectId) => store.getState().forgetProject(projectId))
}
