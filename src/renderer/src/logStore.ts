/**
 * A per-project log the right panel's log tabs show (the Console, and the
 * Network tab after it), kept current from main: the first time a tab shows
 * a project it reads main's log once, and one lazy subscription folds in the
 * batches main pushes for every project. Each project keeps at most
 * `capacity` entries, and "clear" is a view cursor (`logStore.logic.ts`):
 * main is never asked to clear. The tab marks what it shows as seen, for
 * the toolbar's unseen-error badge.
 *
 * Reads and pushes are decoded here too; malformed ones are dropped. A
 * removed project's log is dropped, and what main still pushes for it is
 * ignored.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import {
  applyLogBatch,
  applyLogRead,
  clearLogView,
  EMPTY_PROJECT_LOG,
  markLogSeen,
  type LogBatch,
  type LogItem,
  type LogRead,
  type ProjectLog
} from './logStore.logic'
import { ipcErrorMessage } from './projectsStore'

export type LogBridge = Partial<DesktopBridge>

/** How a store reaches main's log of one kind. */
export interface LogSource<E extends LogItem> {
  /** Names the log in warnings, e.g. `console`. */
  readonly name: string
  readonly capacity: number
  /** Reads a project's log after `since`; `undefined` when the bridge lacks the call. */
  readonly read: (
    bridge: LogBridge,
    projectId: string,
    since: number
  ) => Promise<unknown> | undefined
  readonly decodeRead: (raw: unknown) => (LogRead<E> & { projectId: string }) | null
  /** Follows main's pushes; `undefined` when the bridge lacks the call. */
  readonly subscribe: (
    bridge: LogBridge,
    listener: (raw: unknown) => void
  ) => (() => void) | undefined
  readonly decodeBatch: (raw: unknown) => (LogBatch<E> & { projectId: string }) | null
  /** The entries the tab keeps at all; every entry by default. */
  readonly keep?: (entry: E) => boolean
}

export interface LogStoreState<E extends LogItem> {
  readonly projects: Readonly<Record<string, ProjectLog<E>>>
  /** Reads the project's log once and follows the pushes; a failure is only logged. */
  load: (projectId: string) => Promise<void>
  /** Hides everything the project logged so far, in this tab only. */
  clear: (projectId: string) => void
  /** Marks everything the project logged so far as seen by the user. */
  markSeen: (projectId: string) => void
  /** Drops a removed project's log, and what main pushes for it afterwards. */
  forgetProject: (projectId: string) => void
}

export function createLogStore<E extends LogItem>(
  readBridge: () => LogBridge | undefined,
  source: LogSource<E>
): UseBoundStore<StoreApi<LogStoreState<E>>> {
  /** The bridge the subscription follows; a new bridge is followed instead. */
  let subscribedTo: LogBridge | null = null
  let unsubscribe: (() => void) | undefined
  const reading = new Set<string>()
  const forgotten = new Set<string>()
  const keep = source.keep ?? (() => true)

  return create<LogStoreState<E>>()((set, get) => {
    const updateProject = (
      projectId: string,
      update: (log: ProjectLog<E>) => ProjectLog<E>
    ): void => {
      if (forgotten.has(projectId)) return
      set((state) => {
        const current = state.projects[projectId] ?? (EMPTY_PROJECT_LOG as ProjectLog<E>)
        const next = update(current)
        if (next === current) return state
        return { projects: { ...state.projects, [projectId]: next } }
      })
    }

    const ensureSubscribed = (bridge: LogBridge): void => {
      if (subscribedTo === bridge) return
      unsubscribe?.()
      subscribedTo = bridge
      unsubscribe = source.subscribe(bridge, (raw) => {
        const batch = source.decodeBatch(raw)
        if (!batch) {
          console.warn(`Ignored a malformed ${source.name} batch.`)
          return
        }
        const entries = batch.entries.filter(keep)
        updateProject(batch.projectId, (log) =>
          applyLogBatch(log, { ...batch, entries }, source.capacity)
        )
      })
    }

    return {
      projects: {},

      load: async (projectId) => {
        const bridge = readBridge() ?? {}
        ensureSubscribed(bridge)
        if (get().projects[projectId]?.loaded || reading.has(projectId)) return
        reading.add(projectId)
        try {
          const pending = source.read(bridge, projectId, 0)
          if (!pending) return
          const read = source.decodeRead(await pending)
          if (!read || read.projectId !== projectId) {
            console.warn(`Ignored a malformed ${source.name} read.`)
            return
          }
          const entries = read.entries.filter(keep)
          updateProject(projectId, (log) =>
            applyLogRead(log, { ...read, entries }, source.capacity)
          )
        } catch (cause) {
          console.warn(`Could not read the ${source.name} log.`, ipcErrorMessage(cause))
        } finally {
          reading.delete(projectId)
        }
      },

      clear: (projectId) => updateProject(projectId, clearLogView),

      markSeen: (projectId) => updateProject(projectId, markLogSeen),

      forgetProject: (projectId) => {
        forgotten.add(projectId)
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

export function readDesktopLogBridge(): LogBridge | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}
