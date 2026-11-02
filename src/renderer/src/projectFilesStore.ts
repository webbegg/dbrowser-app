/**
 * Each project's files for the right panel's All files tab (see
 * `shared/contracts/projectFiles.ts`): the list main last answered
 * (`useProjectFileListStore`, a `projectReadStore`: the previous list stays
 * on screen until the next one arrives, and reads of one project never
 * overlap), and the one file the tab shows read only, if any
 * (`useProjectFilesStore`). A file's contents are read when it is opened; an
 * answer for a file the tab has since left (back, or another file) is
 * dropped.
 *
 * Main's typed errors are kept as the answer; a call that rejects (or no
 * desktop bridge at all) is kept as `loadError`.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import type { ProjectFileResponse, ProjectFilesResponse } from '@shared/contracts/projectFiles'
import {
  createProjectReadStore,
  EMPTY_PROJECT_READ,
  forgetRemovedProjects,
  readDesktopBridge,
  selectProjectRead,
  type ProjectRead,
  type ProjectReadStore,
  type ProjectReadStoreState
} from './projectReadStore'
import { ipcErrorMessage } from './projectsStore'

export type ProjectFilesBridge = Pick<DesktopBridge, 'listProjectFiles' | 'readProjectFile'>
export type ProjectFileList = ProjectRead<ProjectFilesResponse>
export type ProjectFileListStoreState = ProjectReadStoreState<ProjectFilesResponse>

export const EMPTY_PROJECT_FILE_LIST: ProjectFileList = EMPTY_PROJECT_READ

/** The file the All files tab shows instead of the tree. */
export interface OpenProjectFile {
  readonly path: string
  /** `null` while it is read. */
  readonly response: ProjectFileResponse | null
  readonly loadError: string | null
}

export interface ProjectFilesStoreState {
  readonly openFiles: Readonly<Record<string, OpenProjectFile>>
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

export function createProjectFileListStore(
  readBridge: () => Partial<Pick<ProjectFilesBridge, 'listProjectFiles'>> | undefined
): ProjectReadStore<ProjectFilesResponse> {
  return createProjectReadStore((projectId) => {
    const listProjectFiles = readBridge()?.listProjectFiles
    if (!listProjectFiles) return Promise.reject(new Error(UNAVAILABLE))
    return listProjectFiles({ projectId })
  })
}

export function createProjectFilesStore(
  readBridge: () => Partial<ProjectFilesBridge> | undefined
): UseBoundStore<StoreApi<ProjectFilesStoreState>> {
  return create<ProjectFilesStoreState>()((set) => {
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

    const close = (projectId: string): void =>
      set((state) =>
        projectId in state.openFiles ? { openFiles: without(state.openFiles, projectId) } : state
      )

    return {
      openFiles: {},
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
      closeFile: close,
      forgetProject: close
    }
  })
}

export const useProjectFileListStore = createProjectFileListStore(readDesktopBridge)
export const useProjectFilesStore = createProjectFilesStore(readDesktopBridge)

forgetRemovedProjects(useProjectFileListStore)
forgetRemovedProjects(useProjectFilesStore)

export function selectProjectFileList(
  state: ProjectFileListStoreState,
  projectId: string
): ProjectFileList {
  return selectProjectRead(state, projectId)
}

export function selectOpenProjectFile(
  state: ProjectFilesStoreState,
  projectId: string
): OpenProjectFile | null {
  return state.openFiles[projectId] ?? null
}
