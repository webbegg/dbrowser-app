/**
 * Each project's files for the right panel's All files tab (see
 * `shared/contracts/projectFiles.ts`): the list main last answered, and the
 * one file the tab shows read only, if any.
 *
 * Like the local changes, a refresh keeps the previous list on screen until
 * the next one arrives, and reads of one project's list never overlap. A
 * file's contents are read when it is opened; an answer for a file the tab
 * has since left (back, or another file) is dropped.
 *
 * Main's typed errors are kept as the answer; a call that rejects (or no
 * desktop bridge at all) is kept as `loadError`.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import type { ProjectFileResponse, ProjectFilesResponse } from '@shared/contracts/projectFiles'
import { ipcErrorMessage, useProjectsStore, watchRemovedProjects } from './projectsStore'

export type ProjectFilesBridge = Pick<DesktopBridge, 'listProjectFiles' | 'readProjectFile'>

export interface ProjectFileList {
  readonly response: ProjectFilesResponse | null
  readonly loadError: string | null
  readonly loading: boolean
}

export const EMPTY_PROJECT_FILE_LIST: ProjectFileList = {
  response: null,
  loadError: null,
  loading: false
}

/** The file the All files tab shows instead of the tree. */
export interface OpenProjectFile {
  readonly path: string
  /** `null` while it is read. */
  readonly response: ProjectFileResponse | null
  readonly loadError: string | null
}

export interface ProjectFilesStoreState {
  readonly lists: Readonly<Record<string, ProjectFileList>>
  readonly openFiles: Readonly<Record<string, OpenProjectFile>>
  /** Reads the project's file list again; resolves once the answer is stored. */
  refresh: (projectId: string) => Promise<void>
  /** Shows `path` in place of the tree and reads its contents. */
  openFile: (projectId: string, path: string) => Promise<void>
  /** Back to the tree. */
  closeFile: (projectId: string) => void
  forgetProject: (projectId: string) => void
}

const UNAVAILABLE = 'Files are only available in the desktop app.'

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const next = { ...record }
  delete next[key]
  return next
}

export function createProjectFilesStore(
  readBridge: () => Partial<ProjectFilesBridge> | undefined
): UseBoundStore<StoreApi<ProjectFilesStoreState>> {
  const inFlight = new Map<string, Promise<void>>()

  return create<ProjectFilesStoreState>()((set, get) => {
    const updateList = (projectId: string, change: Partial<ProjectFileList>): void =>
      set((state) => ({
        lists: {
          ...state.lists,
          [projectId]: { ...(state.lists[projectId] ?? EMPTY_PROJECT_FILE_LIST), ...change }
        }
      }))

    const readList = async (projectId: string): Promise<void> => {
      updateList(projectId, { loading: true })
      try {
        const listProjectFiles = readBridge()?.listProjectFiles
        if (!listProjectFiles) throw new Error(UNAVAILABLE)
        const response = await listProjectFiles({ projectId })
        if (!(projectId in get().lists)) return
        updateList(projectId, { response, loadError: null, loading: false })
      } catch (cause) {
        if (!(projectId in get().lists)) return
        updateList(projectId, { response: null, loadError: ipcErrorMessage(cause), loading: false })
      }
    }

    /** Stores the answer only while the tab still shows the very file it was read for. */
    const settleFile = (
      projectId: string,
      opened: OpenProjectFile,
      change: Partial<OpenProjectFile>
    ): void =>
      set((state) =>
        state.openFiles[projectId] === opened
          ? { openFiles: { ...state.openFiles, [projectId]: { ...opened, ...change } } }
          : state
      )

    return {
      lists: {},
      openFiles: {},
      refresh: (projectId) => {
        const pending = inFlight.get(projectId)
        if (pending) return pending
        const next = readList(projectId).finally(() => inFlight.delete(projectId))
        inFlight.set(projectId, next)
        return next
      },
      openFile: async (projectId, path) => {
        const opened: OpenProjectFile = { path, response: null, loadError: null }
        set((state) => ({ openFiles: { ...state.openFiles, [projectId]: opened } }))
        try {
          const readProjectFile = readBridge()?.readProjectFile
          if (!readProjectFile) throw new Error(UNAVAILABLE)
          const response = await readProjectFile({ projectId, path })
          settleFile(projectId, opened, { response })
        } catch (cause) {
          settleFile(projectId, opened, { loadError: ipcErrorMessage(cause) })
        }
      },
      closeFile: (projectId) =>
        set((state) =>
          projectId in state.openFiles ? { openFiles: without(state.openFiles, projectId) } : state
        ),
      forgetProject: (projectId) =>
        set((state) =>
          projectId in state.lists || projectId in state.openFiles
            ? {
                lists: without(state.lists, projectId),
                openFiles: without(state.openFiles, projectId)
              }
            : state
        )
    }
  })
}

function readDesktopBridge(): Partial<ProjectFilesBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useProjectFilesStore = createProjectFilesStore(readDesktopBridge)

watchRemovedProjects(useProjectsStore, (projectId) =>
  useProjectFilesStore.getState().forgetProject(projectId)
)

export function selectProjectFileList(
  state: ProjectFilesStoreState,
  projectId: string
): ProjectFileList {
  return state.lists[projectId] ?? EMPTY_PROJECT_FILE_LIST
}

export function selectOpenProjectFile(
  state: ProjectFilesStoreState,
  projectId: string
): OpenProjectFile | null {
  return state.openFiles[projectId] ?? null
}
