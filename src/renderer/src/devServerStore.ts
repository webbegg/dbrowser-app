/**
 * Dev server state per project: the plan and trust from main's snapshot,
 * the state main pushes, and the action in flight. The dev servers live in
 * the main process and keep running across project pages; one lazy
 * `onDevServerEvent` subscription keeps every known project current.
 *
 * Starting an untrusted project answers `needs-trust` instead of calling
 * main, so the page can show the trust prompt; main refuses it anyway.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import { decodeDevServerEvent } from '@shared/contracts/devServer'
import { ipcErrorMessage, useProjectsStore, watchRemovedProjects } from './projectsStore'
import {
  applyDevServerSnapshot,
  applyDevServerState,
  EMPTY_DEV_SERVER,
  type DevServerAction,
  type DevServerEntry
} from './devServerStore.logic'

export type { DevServerEntry } from './devServerStore.logic'

export type DevServerBridge = Pick<
  DesktopBridge,
  'getDevServer' | 'trustDevServer' | 'startDevServer' | 'stopDevServer' | 'onDevServerEvent'
>

export interface DevServerStoreState {
  readonly projects: Readonly<Record<string, DevServerEntry>>
  /** Fetches the project's snapshot (a project page mounted, or a retry); a failure is kept as `loadError`. */
  loadDevServer: (projectId: string) => Promise<void>
  /** Starts a trusted project; `needs-trust` (and nothing started) otherwise. */
  startDevServer: (projectId: string) => Promise<'started' | 'needs-trust'>
  /** Records the user's trust, then starts. */
  trustAndStartDevServer: (projectId: string) => Promise<void>
  stopDevServer: (projectId: string) => Promise<void>
  /** Stops, then starts again: the new run reads the project's environment afresh. */
  restartDevServer: (projectId: string) => Promise<void>
  /** Drops a removed project's state, and the state main pushes for it afterwards. */
  forgetProject: (projectId: string) => void
}

/** The bridge calls that answer a snapshot. */
type SnapshotCall = Exclude<keyof DevServerBridge, 'onDevServerEvent'>

const UNAVAILABLE = 'The dev server is only available in the desktop app.'

export function createDevServerStore(
  readBridge: () => Partial<DevServerBridge> | undefined
): UseBoundStore<StoreApi<DevServerStoreState>> {
  let subscribed = false
  /** Pushes per project, so a snapshot requested before one does not undo it. */
  const pushes = new Map<string, number>()
  /** Removed projects: main still pushes their final stop. */
  const forgotten = new Set<string>()

  const bridge = (): Partial<DevServerBridge> => readBridge() ?? {}

  return create<DevServerStoreState>()((set, get) => {
    const updateProject = (
      projectId: string,
      update: (entry: DevServerEntry) => DevServerEntry
    ): void => {
      set((state) => ({
        projects: {
          ...state.projects,
          [projectId]: update(state.projects[projectId] ?? EMPTY_DEV_SERVER)
        }
      }))
    }

    const ensureSubscribed = (): void => {
      const onDevServerEvent = bridge().onDevServerEvent
      if (subscribed || !onDevServerEvent) return
      subscribed = true
      onDevServerEvent((raw) => {
        const event = decodeDevServerEvent(raw)
        if (!event) {
          console.warn('Ignored a malformed dev server event.')
          return
        }
        if (forgotten.has(event.projectId)) return
        pushes.set(event.projectId, (pushes.get(event.projectId) ?? 0) + 1)
        updateProject(event.projectId, (entry) => applyDevServerState(entry, event.state))
      })
    }

    /** Runs a main call that answers a snapshot and folds it in. */
    const request = async (
      projectId: string,
      name: SnapshotCall,
      pending: DevServerAction | null
    ): Promise<void> => {
      ensureSubscribed()
      const method = bridge()[name]
      if (!method) throw new Error(UNAVAILABLE)
      const pushesBefore = pushes.get(projectId) ?? 0
      if (pending) updateProject(projectId, (entry) => ({ ...entry, pending }))
      try {
        const snapshot = await method({ projectId })
        updateProject(projectId, (entry) =>
          applyDevServerSnapshot(entry, snapshot, {
            keepState: (pushes.get(projectId) ?? 0) !== pushesBefore
          })
        )
      } catch (cause) {
        throw new Error(ipcErrorMessage(cause))
      } finally {
        if (pending) {
          updateProject(projectId, (entry) =>
            entry.pending === pending ? { ...entry, pending: null } : entry
          )
        }
      }
    }

    return {
      projects: {},

      loadDevServer: async (projectId) => {
        try {
          await request(projectId, 'getDevServer', null)
        } catch (cause) {
          console.warn('Could not read the dev server.', cause)
          const loadError = cause instanceof Error ? cause.message : 'An error occurred.'
          updateProject(projectId, (entry) => ({ ...entry, loadError }))
        }
      },

      startDevServer: async (projectId) => {
        if (get().projects[projectId]?.info?.trusted !== true) return 'needs-trust'
        await request(projectId, 'startDevServer', 'start')
        return 'started'
      },

      trustAndStartDevServer: async (projectId) => {
        await request(projectId, 'trustDevServer', 'trust')
        await request(projectId, 'startDevServer', 'start')
      },

      stopDevServer: async (projectId) => {
        await request(projectId, 'stopDevServer', 'stop')
      },

      restartDevServer: async (projectId) => {
        await request(projectId, 'stopDevServer', 'stop')
        await request(projectId, 'startDevServer', 'start')
      },

      forgetProject: (projectId) => {
        forgotten.add(projectId)
        pushes.delete(projectId)
        set((state) => {
          if (!(projectId in state.projects)) return state
          const projects = { ...state.projects }
          delete projects[projectId]
          return { projects }
        })
      }
    }
  })
}

function readDesktopBridge(): Partial<DevServerBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useDevServerStore = createDevServerStore(readDesktopBridge)

watchRemovedProjects(useProjectsStore, (projectId) =>
  useDevServerStore.getState().forgetProject(projectId)
)
