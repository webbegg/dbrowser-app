/**
 * Projects from the main process (`<userData>/projects.json`). `load` reads
 * the list once and subscribes to the main process's change pushes, so the
 * sidebar and palette follow changes made anywhere (another window, a
 * finished clone). Mutations also apply their own result right away instead
 * of waiting for the push.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type {
  AddProjectResult,
  CreateNewProjectInput,
  CreateNewProjectResult,
  DesktopBridge,
  Project
} from '@shared/contracts'

type ProjectsBridge = Pick<
  DesktopBridge,
  | 'listProjects'
  | 'addProject'
  | 'createNewProject'
  | 'removeProject'
  | 'openProject'
  | 'revealProject'
  | 'onProjectsChanged'
>

export interface ProjectsState {
  /** `null` until the first load finishes. */
  readonly projects: Project[] | null
  readonly error: string | null
  load: () => Promise<void>
  /** Adds a folder by path; resolves with the new or already existing project. */
  addProject: (path: string) => Promise<AddProjectResult>
  /** Creates a Git repository from a name in a parent folder and adds it. */
  createNewProject: (input: CreateNewProjectInput) => Promise<CreateNewProjectResult>
  removeProject: (projectId: string) => Promise<void>
  /** Marks a project opened (palette ordering). */
  openProject: (projectId: string) => Promise<void>
  revealProject: (projectId: string) => Promise<void>
}

const LOAD_ERROR = 'Could not load your projects.'
const DESKTOP_ONLY = 'Projects are only available in the desktop app.'

/**
 * The message an IPC rejection carries, without Electron's
 * "Error invoking remote method '<channel>': <Name>: " prefix.
 */
export function ipcErrorMessage(cause: unknown): string {
  if (!(cause instanceof Error)) return 'An error occurred.'
  return cause.message
    .replace(/^Error invoking remote method '[^']*': /, '')
    .replace(/^[A-Za-z]*Error: /, '')
}

function upsert(projects: Project[] | null, project: Project): Project[] {
  const list = projects ?? []
  return list.some((entry) => entry.id === project.id)
    ? list.map((entry) => (entry.id === project.id ? project : entry))
    : [...list, project]
}

export function createProjectsStore(
  readBridge: () => Partial<ProjectsBridge> | undefined
): UseBoundStore<StoreApi<ProjectsState>> {
  let loading: Promise<void> | null = null
  let subscribed = false

  const requireBridge = (): ProjectsBridge => {
    const bridge = readBridge()
    if (
      !bridge?.addProject ||
      !bridge.createNewProject ||
      !bridge.removeProject ||
      !bridge.openProject ||
      !bridge.revealProject ||
      !bridge.listProjects ||
      !bridge.onProjectsChanged
    ) {
      throw new Error(DESKTOP_ONLY)
    }
    return bridge as ProjectsBridge
  }

  return create<ProjectsState>()((set, get) => ({
    projects: null,
    error: null,
    load: () => {
      if (get().projects !== null) return Promise.resolve()
      loading ??= (async () => {
        const bridge = readBridge()
        try {
          if (!bridge?.listProjects) {
            set({ projects: [], error: null })
            return
          }
          if (!subscribed && bridge.onProjectsChanged) {
            subscribed = true
            bridge.onProjectsChanged((projects) => set({ projects, error: null }))
          }
          const projects = await bridge.listProjects()
          // A push that landed while the list loaded is at least as new.
          if (get().projects === null) set({ projects, error: null })
        } catch (cause) {
          console.error(LOAD_ERROR, cause)
          set({ error: LOAD_ERROR })
        } finally {
          loading = null
        }
      })()
      return loading
    },
    addProject: async (path) => {
      const result = await requireBridge().addProject(path)
      set((state) => ({ projects: upsert(state.projects, result.project) }))
      return result
    },
    createNewProject: async (input) => {
      const result = await requireBridge().createNewProject(input)
      set((state) => ({ projects: upsert(state.projects, result.project) }))
      return result
    },
    removeProject: async (projectId) => {
      await requireBridge().removeProject(projectId)
      set((state) => ({
        projects: (state.projects ?? []).filter((project) => project.id !== projectId)
      }))
    },
    openProject: async (projectId) => {
      const project = await requireBridge().openProject(projectId)
      if (project) set((state) => ({ projects: upsert(state.projects, project) }))
    },
    revealProject: async (projectId) => {
      await requireBridge().revealProject(projectId)
    }
  }))
}

/**
 * Calls `onRemoved` with each project that leaves the list, whether removed
 * from this window or by a push from another, so per-project state kept
 * elsewhere (terminal tabs, dev server state) can be dropped. The first
 * load reports nothing, and neither does a list going back to unloaded (that
 * is not a removal). Returns the unsubscribe function.
 */
export function watchRemovedProjects(
  store: StoreApi<ProjectsState>,
  onRemoved: (projectId: string) => void
): () => void {
  return store.subscribe((state, previous) => {
    if (previous.projects === null || state.projects === null) return
    if (state.projects === previous.projects) return
    const remaining = new Set(state.projects.map((project) => project.id))
    for (const project of previous.projects) {
      if (!remaining.has(project.id)) onRemoved(project.id)
    }
  })
}

function readDesktopBridge(): Partial<DesktopBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useProjectsStore = createProjectsStore(readDesktopBridge)

/** The project with `projectId` in a loaded list; null for none or an unknown id. */
export function findProject(
  projects: readonly Project[] | null,
  projectId: string | null | undefined
): Project | null {
  if (projectId === null || projectId === undefined || projects === null) return null
  return projects.find((project) => project.id === projectId) ?? null
}

/** The title of the project with `projectId`; null for none, an unknown id or before load. */
export function useProjectTitle(projectId: string | null | undefined): string | null {
  return useProjectsStore((state) => findProject(state.projects, projectId)?.title ?? null)
}
