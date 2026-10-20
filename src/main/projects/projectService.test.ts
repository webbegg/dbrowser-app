import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { RunCommand } from '../providers/runCommand'
import { WorkspaceRootNotDirectoryError } from '../workspace/workspacePaths'
import {
  ProjectFolderNotFoundError,
  createProjectService,
  type ProjectService
} from './projectService'
import { createProjectStore } from './projectStore'

let root: string
let nextId: number

const gitMissing: RunCommand = async () => {
  throw Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })
}

function service(
  runCommand: RunCommand = gitMissing,
  onRemoved?: (projectId: string) => Promise<void>
): ProjectService {
  const store = createProjectStore({
    directory: join(root, 'userData'),
    newId: () => `project-${++nextId}`,
    now: () => new Date('2026-10-14T12:00:00.000Z')
  })
  return createProjectService({
    store,
    homeDirectory: root,
    runCommand,
    ...(onRemoved ? { onRemoved } : {})
  })
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dbrowser-project-service-'))
  nextId = 0
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('createProjectService.addProject', () => {
  it('adds an existing folder titled after its name', async () => {
    await mkdir(join(root, 'code', 'my-app'), { recursive: true })

    const result = await service().addProject('~/code/my-app/')

    expect(result).toMatchObject({
      created: true,
      project: { id: 'project-1', title: 'my-app', workspaceRoot: join(root, 'code', 'my-app') }
    })
  })

  it('rejects a missing folder without creating it', async () => {
    const target = join(root, 'new', 'project')

    const error = await service()
      .addProject(target)
      .catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(ProjectFolderNotFoundError)
    expect(error).toMatchObject({
      code: 'FOLDER_NOT_FOUND',
      message: `Folder does not exist: ${target}`
    })
    await expect(stat(join(root, 'new'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects a path that is a file', async () => {
    const filePath = join(root, 'notes.txt')
    await writeFile(filePath, 'x')

    await expect(service().addProject(filePath)).rejects.toBeInstanceOf(
      WorkspaceRootNotDirectoryError
    )
  })

  it('rejects an empty path', async () => {
    await expect(service().addProject('   ')).rejects.toThrow('Enter a folder path.')
  })

  it('returns the existing project without recreating a deleted folder', async () => {
    const target = join(root, 'app')
    await mkdir(target)
    const projects = service()
    const first = await projects.addProject(target)
    await rm(target, { recursive: true })

    const second = await projects.addProject(`${target}/`)

    expect(second).toEqual({ created: false, project: first.project })
    await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('createProjectService.createNewProject', () => {
  it('creates <parent>/<slug>, adds it titled after the name, and suffixes a taken slug', async () => {
    await mkdir(join(root, 'projects'))
    const ok: RunCommand = async () => ({ code: 0, stdout: '', stderr: '' })
    const projects = service(ok)

    const first = await projects.createNewProject({
      name: ' Pinball Stats ',
      parentPath: '~/projects'
    })
    const second = await projects.createNewProject({
      name: 'Pinball Stats',
      parentPath: '~/projects/'
    })

    expect(first).toMatchObject({
      created: true,
      warning: null,
      project: { title: 'Pinball Stats', workspaceRoot: join(root, 'projects', 'pinball-stats') }
    })
    expect(second.project.workspaceRoot).toBe(join(root, 'projects', 'pinball-stats-2'))
    expect((await projects.list()).map((project) => project.workspaceRoot)).toEqual([
      join(root, 'projects', 'pinball-stats'),
      join(root, 'projects', 'pinball-stats-2')
    ])
  })

  it('keeps the folder and README and warns when git is missing', async () => {
    const result = await service().createNewProject({ name: 'Offline', parentPath: root })

    expect(result.warning).toMatchObject({ kind: 'git-missing' })
    expect(await readFile(join(root, 'offline', 'README.md'), 'utf8')).toBe('# Offline\n')
  })

  it('runs git only once the login-shell PATH is ready', async () => {
    let release = (): void => undefined
    const gitReady = new Promise<void>((resolve) => {
      release = resolve
    })
    const calls: string[] = []
    const runCommand: RunCommand = async (command) => {
      calls.push(command)
      return { code: 0, stdout: '', stderr: '' }
    }
    const projects = createProjectService({
      store: createProjectStore({ directory: join(root, 'userData') }),
      homeDirectory: root,
      runCommand,
      gitReady
    })

    const created = projects.createNewProject({ name: 'Later', parentPath: root })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(calls).toEqual([])
    release()

    await expect(created).resolves.toMatchObject({ warning: null })
    expect(calls.length).toBeGreaterThan(0)
  })

  it('rejects a missing parent folder or an empty name without creating anything', async () => {
    await expect(
      service().createNewProject({ name: 'App', parentPath: '~/missing' })
    ).rejects.toBeInstanceOf(ProjectFolderNotFoundError)
    await expect(service().createNewProject({ name: '  ', parentPath: root })).rejects.toThrow(
      'Enter a project name.'
    )
    expect(await readdir(root)).toEqual([])
  })
})

describe('createProjectService.removeProject', () => {
  it("cleans up a removed project's processes and data in the background", async () => {
    await mkdir(join(root, 'app'))
    let finishCleanup: () => void = () => {}
    const removed: string[] = []
    const projects = service(gitMissing, (projectId) => {
      removed.push(projectId)
      return new Promise<void>((resolve) => (finishCleanup = resolve))
    })
    const { project } = await projects.addProject(join(root, 'app'))

    // The removal answers without waiting for the cleanup (a dev server may take seconds).
    await expect(projects.removeProject(project.id)).resolves.toBe(true)
    expect(removed).toEqual([project.id])
    finishCleanup()

    await expect(projects.removeProject(project.id)).resolves.toBe(false)
    expect(removed).toEqual([project.id])
  })

  it('still removes the project when the cleanup fails', async () => {
    await mkdir(join(root, 'app'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const projects = service(gitMissing, async () => {
      throw new Error('boom')
    })
    const { project } = await projects.addProject(join(root, 'app'))

    await expect(projects.removeProject(project.id)).resolves.toBe(true)
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    expect(await projects.list()).toEqual([])
    warn.mockRestore()
  })
})
