/**
 * Project operations behind the IPC handlers. Adding a folder follows the
 * upstream add-project chain: resolve the typed path (`~`, absolute), return
 * the existing project when that folder already is one, otherwise require an
 * existing directory and store it titled after the folder name. A missing
 * folder is an error; only "New project" creates folders (see
 * `newProjectScaffold`). Later flows (Git URL clone) add their destination
 * the same way.
 */
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import type {
  AddProjectResult,
  CreateNewProjectInput,
  CreateNewProjectResult,
  Project
} from '@shared/contracts/project'
import { findProjectByPath, inferProjectTitleFromPath } from '@shared/projectPaths'
import type { RunCommand } from '../providers/runCommand'
import {
  WorkspaceRootNotExistsError,
  expandHomePath,
  normalizeWorkspaceRoot
} from '../workspace/workspacePaths'
import { scaffoldNewProject } from './newProjectScaffold'
import type { ProjectStore } from './projectStore'

export class ProjectFolderNotFoundError extends Error {
  readonly code = 'FOLDER_NOT_FOUND'
  constructor(readonly folder: string) {
    super(`Folder does not exist: ${folder}`)
    this.name = 'ProjectFolderNotFoundError'
  }
}

export interface ProjectService {
  list(): Promise<Project[]>
  getProject(id: string): Promise<Project | null>
  /** Adds an existing folder by path; an existing project is returned. */
  addProject(rawPath: string): Promise<AddProjectResult>
  /** Creates `<parent>/<slug>` as a Git repository and adds it (see `scaffoldNewProject`). */
  createNewProject(input: CreateNewProjectInput): Promise<CreateNewProjectResult>
  /**
   * Removes a project from the list; never deletes its files. Its cleanup
   * (`onRemoved`) runs in the background.
   */
  removeProject(id: string): Promise<boolean>
  /** Marks a project opened (palette ordering); `null` for an unknown id. */
  openProject(id: string): Promise<Project | null>
  subscribe(listener: (projects: Project[]) => void): () => void
}

export function createProjectService(options: {
  readonly store: ProjectStore
  readonly homeDirectory?: string
  /** Runs `git` for new projects; the default spawns it with the current PATH. */
  readonly runCommand?: RunCommand
  /** The environment `git` runs with; defaults to `process.env` at call time. */
  readonly gitEnv?: () => NodeJS.ProcessEnv
  /** Settles once PATH is repaired from the login shell; new projects wait for it. */
  readonly gitReady?: Promise<unknown>
  /**
   * Runs after a project was removed: stops its processes and deletes what
   * dbrowser kept for it. Not awaited by `removeProject` (a dev server may
   * take seconds to stop); a failure is logged.
   */
  readonly onRemoved?: (projectId: string) => Promise<void>
}): ProjectService {
  const { store } = options
  const home = (): string => options.homeDirectory ?? homedir()

  /** The typed folder, normalized; rejects when it is missing or not a directory. */
  const requireExistingFolder = async (rawPath: string): Promise<string> => {
    try {
      return await normalizeWorkspaceRoot(rawPath, { homeDirectory: home() })
    } catch (cause) {
      if (cause instanceof WorkspaceRootNotExistsError) {
        throw new ProjectFolderNotFoundError(cause.normalizedWorkspaceRoot)
      }
      throw cause
    }
  }

  return {
    list: () => store.list(),
    getProject: (id) => store.get(id),
    addProject: async (rawPath) => {
      const trimmed = rawPath.trim()
      if (trimmed.length === 0) {
        throw new Error('Enter a folder path.')
      }
      // Look the folder up before touching the disk, so re-adding a project
      // whose folder was deleted opens it instead of failing.
      const existing = findProjectByPath(
        await store.list(),
        resolve(expandHomePath(trimmed, home()))
      )
      if (existing) {
        return store.add({ workspaceRoot: existing.workspaceRoot, title: existing.title })
      }
      const workspaceRoot = await requireExistingFolder(trimmed)
      return store.add({ workspaceRoot, title: inferProjectTitleFromPath(workspaceRoot) })
    },
    createNewProject: async (input) => {
      const name = input.name.trim()
      if (name.length === 0) {
        throw new Error('Enter a project name.')
      }
      const parentDirectory = await requireExistingFolder(input.parentPath)
      await options.gitReady
      const { workspaceRoot, warning } = await scaffoldNewProject({
        parentDirectory,
        name,
        ...(options.runCommand ? { runCommand: options.runCommand } : {}),
        ...(options.gitEnv ? { env: options.gitEnv } : {})
      })
      try {
        const result = await store.add({ workspaceRoot, title: name })
        return { ...result, warning }
      } catch (cause) {
        // The folder was claimed a moment ago and no project owns it yet.
        await rm(workspaceRoot, { recursive: true, force: true }).catch(() => undefined)
        throw cause
      }
    },
    removeProject: async (id) => {
      const removed = await store.remove(id)
      if (removed && options.onRemoved) {
        options.onRemoved(id).catch((cause: unknown) => {
          console.warn('Could not clean up a removed project.', cause)
        })
      }
      return removed
    },
    openProject: (id) => store.touch(id),
    subscribe: (listener) => store.subscribe(listener)
  }
}
