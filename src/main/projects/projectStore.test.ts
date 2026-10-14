import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  PROJECTS_FILE_NAME,
  createProjectStore,
  type ProjectStore,
  type ProjectStoreFileSystem
} from './projectStore'

let directory: string
let clock: number
let nextId: number

function store(fs?: ProjectStoreFileSystem): ProjectStore {
  return createProjectStore({
    directory,
    ...(fs ? { fs } : {}),
    now: () => new Date(clock),
    newId: () => `project-${++nextId}`
  })
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dbrowser-project-store-'))
  clock = Date.parse('2026-10-14T12:00:00.000Z')
  nextId = 0
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

async function readStoredFile(): Promise<unknown> {
  return JSON.parse(await readFile(join(directory, PROJECTS_FILE_NAME), 'utf8'))
}

describe('createProjectStore', () => {
  it('starts empty when no file exists', async () => {
    await expect(store().list()).resolves.toEqual([])
  })

  it('adds a project and persists it', async () => {
    const result = await store().add({ workspaceRoot: '/repo/app', title: 'app' })

    expect(result).toEqual({
      created: true,
      project: {
        id: 'project-1',
        title: 'app',
        workspaceRoot: '/repo/app',
        createdAt: '2026-10-14T12:00:00.000Z',
        lastOpenedAt: '2026-10-14T12:00:00.000Z'
      }
    })
    expect(await readStoredFile()).toEqual({ version: 1, projects: [result.project] })
    await expect(store().list()).resolves.toEqual([result.project])
  })

  it('returns the existing project for the same path and marks it opened', async () => {
    const projects = store()
    const first = await projects.add({ workspaceRoot: '/repo/app', title: 'app' })
    clock += 60_000

    const second = await projects.add({ workspaceRoot: '/repo/app/', title: 'other' })

    expect(second.created).toBe(false)
    expect(second.project).toEqual({
      ...first.project,
      lastOpenedAt: '2026-10-14T12:01:00.000Z'
    })
    await expect(projects.list()).resolves.toHaveLength(1)
  })

  it('compares windows paths without case or separator differences', async () => {
    const projects = store()
    await projects.add({ workspaceRoot: 'C:\\Work\\Repo', title: 'Repo' })

    await expect(
      projects.add({ workspaceRoot: 'c:/work/repo/', title: 'repo' })
    ).resolves.toMatchObject({
      created: false
    })
  })

  it('serializes concurrent adds of the same path into one project', async () => {
    const projects = store()

    const results = await Promise.all([
      projects.add({ workspaceRoot: '/repo/app', title: 'app' }),
      projects.add({ workspaceRoot: '/repo/app', title: 'app' })
    ])

    expect(results.map((result) => result.created)).toEqual([true, false])
    await expect(store().list()).resolves.toHaveLength(1)
  })

  it('removes a project from the list only', async () => {
    const projects = store()
    const { project } = await projects.add({ workspaceRoot: directory, title: 'dir' })

    await expect(projects.remove(project.id)).resolves.toBe(true)
    await expect(projects.remove(project.id)).resolves.toBe(false)
    await expect(projects.list()).resolves.toEqual([])
    // The folder itself is untouched.
    await expect(readdir(directory)).resolves.toContain(PROJECTS_FILE_NAME)
  })

  it('touches lastOpenedAt and finds projects by id', async () => {
    const projects = store()
    const { project } = await projects.add({ workspaceRoot: '/repo/app', title: 'app' })
    clock += 5_000

    await expect(projects.touch(project.id)).resolves.toMatchObject({
      lastOpenedAt: '2026-10-14T12:00:05.000Z'
    })
    await expect(projects.get(project.id)).resolves.toMatchObject({
      lastOpenedAt: '2026-10-14T12:00:05.000Z'
    })
    await expect(projects.touch('missing')).resolves.toBeNull()
    await expect(projects.get('missing')).resolves.toBeNull()
  })

  it('notifies subscribers after each change', async () => {
    const projects = store()
    const listener = vi.fn()
    const unsubscribe = projects.subscribe(listener)

    const { project } = await projects.add({ workspaceRoot: '/repo/app', title: 'app' })
    await projects.remove(project.id)
    unsubscribe()
    await projects.add({ workspaceRoot: '/repo/web', title: 'web' })

    expect(listener.mock.calls).toEqual([[[project]], [[]]])
  })

  it('moves a corrupt file aside and starts empty', async () => {
    await writeFile(join(directory, PROJECTS_FILE_NAME), '{not json')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const projects = store()
    await expect(projects.list()).resolves.toEqual([])
    await projects.add({ workspaceRoot: '/repo/app', title: 'app' })

    const files = await readdir(directory)
    const backup = files.find((name) => name.startsWith(`${PROJECTS_FILE_NAME}.corrupt-`))
    expect(backup).toBeDefined()
    await expect(readFile(join(directory, backup!), 'utf8')).resolves.toBe('{not json')
    await expect(store().list()).resolves.toHaveLength(1)
    warn.mockRestore()
  })

  it('skips invalid entries but keeps valid ones', async () => {
    await writeFile(
      join(directory, PROJECTS_FILE_NAME),
      JSON.stringify({
        version: 1,
        projects: [
          { id: 'ok', title: 'ok', workspaceRoot: '/ok', createdAt: 'a', lastOpenedAt: 'a' },
          { id: 'broken' }
        ]
      })
    )

    await expect(store().list()).resolves.toEqual([
      { id: 'ok', title: 'ok', workspaceRoot: '/ok', createdAt: 'a', lastOpenedAt: 'a' }
    ])
  })

  it('fails without overwriting when the file cannot be read', async () => {
    const writeFileSpy = vi.fn(async () => undefined)
    const fs: ProjectStoreFileSystem = {
      readFile: async () => {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
      },
      writeFile: writeFileSpy,
      rename: async () => undefined,
      mkdir: async () => undefined,
      rm: async () => undefined
    }
    const projects = store(fs)

    await expect(projects.list()).rejects.toThrow('EACCES')
    await expect(projects.add({ workspaceRoot: '/repo/app', title: 'app' })).rejects.toThrow(
      'EACCES'
    )
    expect(writeFileSpy).not.toHaveBeenCalled()
  })
})
