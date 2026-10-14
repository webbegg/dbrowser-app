import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { WorkspaceRootNotDirectoryError } from '../workspace/workspacePaths'
import { createProjectService, type ProjectService } from './projectService'
import { createProjectStore } from './projectStore'

let root: string
let nextId: number

function service(): ProjectService {
  const store = createProjectStore({
    directory: join(root, 'userData'),
    newId: () => `project-${++nextId}`,
    now: () => new Date('2026-10-14T12:00:00.000Z')
  })
  return createProjectService({ store, homeDirectory: root })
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

  it('creates a missing folder before adding it', async () => {
    const target = join(root, 'new', 'project')

    const result = await service().addProject(target)

    expect(result.created).toBe(true)
    expect((await stat(target)).isDirectory()).toBe(true)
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
    const projects = service()
    const first = await projects.addProject(target)
    await rm(target, { recursive: true })

    const second = await projects.addProject(`${target}/`)

    expect(second).toEqual({ created: false, project: first.project })
    await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
