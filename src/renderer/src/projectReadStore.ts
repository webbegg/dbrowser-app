/**
 * One read per project, kept as main last answered it: the shape the right
 * panel's stores share (local changes, local git status, the current pull
 * request, the project's file list). Each store only says how to read.
 *
 * A read keeps the previous answer on screen until the next one arrives, so
 * a refresh never flashes the view away, and reads of one project never
 * overlap. A refresh is always answered by a read that starts after it was
 * asked for: one asked for while a read is in flight waits for it and then
 * reads again, so a refresh after a change (an agent edit, a merge) never
 * settles with an answer from before it. Every refresh asked for during one
 * read shares that single next read, forced if any of them was. `force` is
 * handed to the read (the pull request store uses it to skip main's short
 * GitHub cache).
 *
 * Main's typed errors are kept as the answer; a read that rejects (or no
 * desktop bridge at all) is kept as `loadError`. Forgetting a project drops
 * its queued read (its waiting refreshes settle without reading) and the
 * answer of the read in flight, so nothing brings the project back; a
 * refresh after that starts afresh, without waiting for the dropped read.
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

/** One project's reads: the one in flight, and the one asked for after it started. */
interface ReadLane {
  readonly running: Promise<void>
  queued: QueuedRead | null
}

interface QueuedRead {
  force: boolean
  /** Set when the project is forgotten before the queued read starts. */
  dropped: boolean
  readonly settled: Promise<void>
}

export function createProjectReadStore<Response>(
  read: ProjectReader<Response>
): ProjectReadStore<Response> {
  const lanes = new Map<string, ReadLane>()
  /** Bumped when a project is forgotten, so a read started before that stores nothing. */
  const generations = new Map<string, number>()

  return create<ProjectReadStoreState<Response>>()((set) => {
    const update = (projectId: string, change: Partial<ProjectRead<Response>>): void =>
      set((state) => ({
        byProjectId: {
          ...state.byProjectId,
          [projectId]: { ...(state.byProjectId[projectId] ?? EMPTY_PROJECT_READ), ...change }
        }
      }))

    const readAndStore = async (projectId: string, force: boolean): Promise<void> => {
      const generation = generations.get(projectId) ?? 0
      const current = (): boolean => (generations.get(projectId) ?? 0) === generation
      update(projectId, { loading: true })
      try {
        const response = await read(projectId, { force })
        if (!current()) return
        update(projectId, { response, loadError: null, loading: false })
      } catch (cause) {
        if (!current()) return
        update(projectId, { response: null, loadError: ipcErrorMessage(cause), loading: false })
      }
    }

    // `readAndStore` never rejects, so a lane always moves on.
    const start = (projectId: string, force: boolean): Promise<void> => {
      const lane: ReadLane = { running: readAndStore(projectId, force), queued: null }
      lanes.set(projectId, lane)
      void lane.running.then(() => {
        if (lanes.get(projectId) === lane && lane.queued === null) lanes.delete(projectId)
      })
      return lane.running
    }

    return {
      byProjectId: {},
      refresh: (projectId, options) => {
        const force = options?.force === true
        const lane = lanes.get(projectId)
        if (!lane) return start(projectId, force)
        if (lane.queued) {
          lane.queued.force ||= force
          return lane.queued.settled
        }
        const queued: QueuedRead = {
          force,
          dropped: false,
          settled: lane.running.then(() =>
            queued.dropped ? undefined : start(projectId, queued.force)
          )
        }
        lane.queued = queued
        return queued.settled
      },
      forgetProject: (projectId) => {
        const lane = lanes.get(projectId)
        if (lane?.queued) lane.queued.dropped = true
        lanes.delete(projectId)
        generations.set(projectId, (generations.get(projectId) ?? 0) + 1)
        set((state) => {
          if (!(projectId in state.byProjectId)) return state
          const byProjectId = { ...state.byProjectId }
          delete byProjectId[projectId]
          return { byProjectId }
        })
      }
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
