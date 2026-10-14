/**
 * Project operations behind the IPC handlers. Adding a folder follows the
 * upstream add-project chain: resolve the typed path (`~`, absolute), return
 * the existing project when that folder already is one, otherwise create the
 * folder if it is missing, require a directory, and store it titled after the
 * folder name. Later flows (Git URL clone) add their destination the same way.
 */
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import type { AddProjectResult, Project } from '@shared/contracts/project'
import { findProjectByPath, inferProjectTitleFromPath } from '@shared/projectPaths'
import { expandHomePath, normalizeWorkspaceRoot } from '../workspace/workspacePaths'
import type { ProjectStore } from './projectStore'

export interface ProjectService {
  list(): Promise<Project[]>
  getProject(id: string): Promise<Project | null>
  /** Adds a folder by path, creating it when missing; an existing project is returned. */
  addProject(rawPath: string): Promise<AddProjectResult>
  /** Removes a project from the list; never deletes files. */
  removeProject(id: string): Promise<boolean>
  /** Marks a project opened (palette ordering); `null` for an unknown id. */
  openProject(id: string): Promise<Project | null>
  subscribe(listener: (projects: Project[]) => void): () => void
}

export function createProjectService(options: {
  readonly store: ProjectStore
  readonly homeDirectory?: string
}): ProjectService {
  const { store } = options
  const home = (): string => options.homeDirectory ?? homedir()

  return {
    list: () => store.list(),
    getProject: (id) => store.get(id),
    addProject: async (rawPath) => {
      const trimmed = rawPath.trim()
      if (trimmed.length === 0) {
        throw new Error('Enter a folder path.')
      }
      // Look the folder up before touching the disk, so re-adding a project
      // whose folder was deleted opens it instead of recreating the folder.
      const existing = findProjectByPath(
        await store.list(),
        resolve(expandHomePath(trimmed, home()))
      )
      if (existing) {
        return store.add({ workspaceRoot: existing.workspaceRoot, title: existing.title })
      }
      const workspaceRoot = await normalizeWorkspaceRoot(trimmed, {
        createIfMissing: true,
        homeDirectory: home()
      })
      return store.add({ workspaceRoot, title: inferProjectTitleFromPath(workspaceRoot) })
    },
    removeProject: (id) => store.remove(id),
    openProject: (id) => store.touch(id),
    subscribe: (listener) => store.subscribe(listener)
  }
}
