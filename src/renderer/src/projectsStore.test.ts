import { describe, expect, it, vi } from 'vitest'

import type { DesktopBridge, Project } from '@shared/contracts'
import {
  createProjectsStore,
  findProject,
  ipcErrorMessage,
  watchRemovedProjects
} from './projectsStore'

function project(id: string, overrides: Partial<Project> = {}): Project {
  return {
    id,
    title: id,
    workspaceRoot: `/repo/${id}`,
    createdAt: '2026-10-14T12:00:00.000Z',
    lastOpenedAt: '2026-10-14T12:00:00.000Z',
    ...overrides
  }
}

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

function fakeBridge(initial: Project[]): {
  bridge: ProjectsBridge
  emit: (projects: Project[]) => void
} {
  let listener: ((projects: Project[]) => void) | null = null
  const bridge: ProjectsBridge = {
    listProjects: vi.fn(async () => initial),
    addProject: vi.fn(async () => ({ created: true, project: project('new') })),
    createNewProject: vi.fn(async () => ({
      created: true,
      project: project('fresh'),
      warning: { kind: 'commit-failed' as const, message: 'no identity' }
    })),
    removeProject: vi.fn(async () => true),
    openProject: vi.fn(async (id: string) => project(id, { lastOpenedAt: 'later' })),
    revealProject: vi.fn(async () => undefined),
    onProjectsChanged: vi.fn((next) => {
      listener = next
      return () => {
        listener = null
      }
    })
  }
  return { bridge, emit: (projects) => listener?.(projects) }
}

describe('createProjectsStore', () => {
  it('loads the list once and follows pushed changes', async () => {
    const { bridge, emit } = fakeBridge([project('a')])
    const store = createProjectsStore(() => bridge)

    await Promise.all([store.getState().load(), store.getState().load()])
    expect(store.getState().projects).toEqual([project('a')])
    expect(bridge.listProjects).toHaveBeenCalledTimes(1)
    expect(bridge.onProjectsChanged).toHaveBeenCalledTimes(1)

    emit([project('a'), project('b')])
    expect(store.getState().projects?.map((entry) => entry.id)).toEqual(['a', 'b'])
  })

  it('records a load failure', async () => {
    const { bridge } = fakeBridge([])
    vi.mocked(bridge.listProjects).mockRejectedValueOnce(new Error('boom'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const store = createProjectsStore(() => bridge)

    await store.getState().load()

    expect(store.getState().projects).toBeNull()
    expect(store.getState().error).toBe('Could not load your projects.')
    error.mockRestore()
  })

  it('applies an added project without waiting for the push', async () => {
    const { bridge } = fakeBridge([project('a')])
    const store = createProjectsStore(() => bridge)
    await store.getState().load()

    const result = await store.getState().addProject('~/code/new')

    expect(bridge.addProject).toHaveBeenCalledWith('~/code/new')
    expect(result.project.id).toBe('new')
    expect(store.getState().projects?.map((entry) => entry.id)).toEqual(['a', 'new'])
  })

  it('applies a new project and passes its warning through', async () => {
    const { bridge } = fakeBridge([project('a')])
    const store = createProjectsStore(() => bridge)
    await store.getState().load()

    const result = await store
      .getState()
      .createNewProject({ name: 'Fresh', parentPath: '~/projects' })

    expect(bridge.createNewProject).toHaveBeenCalledWith({
      name: 'Fresh',
      parentPath: '~/projects'
    })
    expect(result.warning).toEqual({ kind: 'commit-failed', message: 'no identity' })
    expect(store.getState().projects?.map((entry) => entry.id)).toEqual(['a', 'fresh'])
  })

  it('replaces an existing project instead of duplicating it', async () => {
    const { bridge } = fakeBridge([project('a')])
    vi.mocked(bridge.addProject).mockResolvedValueOnce({
      created: false,
      project: project('a', { lastOpenedAt: 'later' })
    })
    const store = createProjectsStore(() => bridge)
    await store.getState().load()

    await store.getState().addProject('/repo/a')

    expect(store.getState().projects).toEqual([project('a', { lastOpenedAt: 'later' })])
  })

  it('removes and opens projects', async () => {
    const { bridge } = fakeBridge([project('a'), project('b')])
    const store = createProjectsStore(() => bridge)
    await store.getState().load()

    await store.getState().openProject('b')
    expect(store.getState().projects?.[1]?.lastOpenedAt).toBe('later')

    await store.getState().removeProject('a')
    expect(bridge.removeProject).toHaveBeenCalledWith('a')
    expect(store.getState().projects?.map((entry) => entry.id)).toEqual(['b'])
  })

  it('rejects mutations outside the desktop app', async () => {
    const store = createProjectsStore(() => undefined)

    await store.getState().load()
    expect(store.getState().projects).toEqual([])
    await expect(store.getState().addProject('/x')).rejects.toThrow(
      'Projects are only available in the desktop app.'
    )
  })
})

describe('findProject', () => {
  it('finds a project of a loaded list by id, and nothing otherwise', () => {
    const projects = [project('web', { title: 'Web' }), project('api')]
    expect(findProject(projects, 'web')?.title).toBe('Web')
    expect(findProject(projects, 'gone')).toBeNull()
    expect(findProject(projects, null)).toBeNull()
    expect(findProject(projects, undefined)).toBeNull()
    expect(findProject(null, 'web')).toBeNull()
  })
})

describe('ipcErrorMessage', () => {
  it('strips the IPC transport prefix and the error name', () => {
    expect(
      ipcErrorMessage(
        new Error(
          "Error invoking remote method 'desktop:add-project': WorkspaceRootNotDirectoryError: Workspace root is not a directory: /x"
        )
      )
    ).toBe('Workspace root is not a directory: /x')
    expect(
      ipcErrorMessage(new Error("Error invoking remote method 'x': Error: Project not found"))
    ).toBe('Project not found')
    expect(ipcErrorMessage(new Error('plain'))).toBe('plain')
    expect(ipcErrorMessage('nope')).toBe('An error occurred.')
  })
})

describe('watchRemovedProjects', () => {
  it('reports the projects that leave the list, removed here or pushed from elsewhere', async () => {
    const { bridge, emit } = fakeBridge([project('a'), project('b'), project('c')])
    const store = createProjectsStore(() => bridge)
    const removed: string[] = []
    const stop = watchRemovedProjects(store, (projectId) => removed.push(projectId))

    await store.getState().load()
    await store.getState().removeProject('a')
    emit([project('c'), project('d')])
    stop()
    emit([])

    expect(removed).toEqual(['a', 'b'])
  })

  it('reports nothing when the list goes back to unloaded', async () => {
    const { bridge } = fakeBridge([project('a'), project('b')])
    const store = createProjectsStore(() => bridge)
    const removed: string[] = []
    const stop = watchRemovedProjects(store, (projectId) => removed.push(projectId))

    await store.getState().load()
    store.setState({ projects: null })
    stop()

    expect(removed).toEqual([])
  })
})
