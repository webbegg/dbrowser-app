/**
 * JSON project list in the Electron `userData` directory (`projects.json`).
 *
 * Projects are deduplicated by normalized `workspaceRoot`: adding a folder
 * that already is a project returns that project (and marks it opened).
 * Removing a project only drops it from the list; its folder is untouched.
 *
 * Writes go to a temporary file renamed over `projects.json` and are
 * serialized, like the settings store. A file that is not valid JSON is moved
 * aside (`projects.json.corrupt-<time>`) and the list starts empty; any other
 * read failure rejects and nothing is written, so an unreadable list is never
 * overwritten. The file system, clock and id factory are injectable.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import * as nodeFs from 'node:fs/promises'
import { join } from 'node:path'

import {
  decodeProjectList,
  type AddProjectResult,
  type Project,
  type StoredProjectsFile
} from '@shared/contracts/project'
import { findProjectByPath } from '@shared/projectPaths'

export interface ProjectStoreFileSystem {
  readFile(path: string, encoding: 'utf8'): Promise<string>
  writeFile(path: string, data: string, encoding: 'utf8'): Promise<void>
  rename(from: string, to: string): Promise<void>
  mkdir(path: string, options: { recursive: true }): Promise<unknown>
  rm(path: string, options: { force: true }): Promise<void>
}

export interface ProjectStore {
  readonly filePath: string
  list(): Promise<Project[]>
  get(id: string): Promise<Project | null>
  /** Adds a folder (already normalized) or returns the project that has it. */
  add(input: { readonly workspaceRoot: string; readonly title: string }): Promise<AddProjectResult>
  /** Drops a project from the list; resolves `false` when it was not there. */
  remove(id: string): Promise<boolean>
  /** Stamps `lastOpenedAt`; resolves `null` for an unknown id. */
  touch(id: string): Promise<Project | null>
  /** Called with the full list after every change; returns the unsubscribe function. */
  subscribe(listener: (projects: Project[]) => void): () => void
}

export const PROJECTS_FILE_NAME = 'projects.json'

export function createProjectStore(options: {
  readonly directory: string
  readonly fs?: ProjectStoreFileSystem
  readonly now?: () => Date
  readonly newId?: () => string
}): ProjectStore {
  const fs = options.fs ?? nodeFs
  const now = options.now ?? (() => new Date())
  const newId = options.newId ?? randomUUID
  const filePath = join(options.directory, PROJECTS_FILE_NAME)
  const listeners = new Set<(projects: Project[]) => void>()
  let projects: Project[] = []
  let loading: Promise<Project[]> | null = null
  // Every mutation chains on the previous one so concurrent changes apply in order.
  let queue: Promise<unknown> = Promise.resolve()

  const readFromDisk = async (): Promise<Project[]> => {
    let text: string
    try {
      text = await fs.readFile(filePath, 'utf8')
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return []
      throw cause
    }
    try {
      return decodeProjectList(JSON.parse(text))
    } catch (cause) {
      const backupPath = `${filePath}.corrupt-${now().getTime()}`
      console.warn(`The project list is not valid JSON; moved it to ${backupPath}.`, cause)
      await fs.rename(filePath, backupPath)
      return []
    }
  }

  // Resolves once the file was read; callers then read `projects`, which later
  // commits replace.
  const load = (): Promise<unknown> => {
    if (!loading) {
      loading = readFromDisk().then((loaded) => {
        projects = loaded
        return loaded
      })
      // A failed read is retried on the next call instead of being cached.
      loading.catch(() => {
        loading = null
      })
    }
    return loading
  }

  const writeAtomically = async (next: Project[]): Promise<void> => {
    await fs.mkdir(options.directory, { recursive: true })
    const file: StoredProjectsFile = { version: 1, projects: next }
    const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    try {
      await fs.writeFile(tempPath, `${JSON.stringify(file, null, 2)}\n`, 'utf8')
      await fs.rename(tempPath, filePath)
    } catch (cause) {
      await fs.rm(tempPath, { force: true }).catch(() => undefined)
      throw cause
    }
  }

  const commit = async (next: Project[]): Promise<void> => {
    await writeAtomically(next)
    projects = next
    const snapshot = [...next]
    for (const listener of listeners) {
      try {
        listener(snapshot)
      } catch (cause) {
        console.error('A project list listener failed.', cause)
      }
    }
  }

  const enqueue = <T>(run: () => Promise<T>): Promise<T> => {
    const result = queue.then(run, run)
    queue = result.catch(() => undefined)
    return result
  }

  const touchLoaded = async (id: string): Promise<Project | null> => {
    const index = projects.findIndex((project) => project.id === id)
    if (index < 0) return null
    const touched: Project = { ...projects[index]!, lastOpenedAt: now().toISOString() }
    await commit(projects.map((project, position) => (position === index ? touched : project)))
    return touched
  }

  return {
    filePath,
    list: async () => {
      await load()
      return [...projects]
    },
    get: async (id) => {
      await load()
      return projects.find((project) => project.id === id) ?? null
    },
    add: (input) =>
      enqueue(async () => {
        await load()
        const existing = findProjectByPath(projects, input.workspaceRoot)
        if (existing) {
          const project = (await touchLoaded(existing.id)) ?? existing
          return { project, created: false }
        }
        const timestamp = now().toISOString()
        const project: Project = {
          id: newId(),
          title: input.title,
          workspaceRoot: input.workspaceRoot,
          createdAt: timestamp,
          lastOpenedAt: timestamp
        }
        await commit([...projects, project])
        return { project, created: true }
      }),
    remove: (id) =>
      enqueue(async () => {
        await load()
        if (!projects.some((project) => project.id === id)) return false
        await commit(projects.filter((project) => project.id !== id))
        return true
      }),
    touch: (id) =>
      enqueue(async () => {
        await load()
        return touchLoaded(id)
      }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
