import { describe, expect, it, vi } from 'vitest'

import type { DesktopBridge, ProjectCloneSnapshot } from '@shared/contracts'
import { createCloneStore, type ClonesBridge } from './cloneStore'

function clone(
  cloneId: string,
  overrides: Partial<ProjectCloneSnapshot> = {}
): ProjectCloneSnapshot {
  return {
    cloneId,
    remoteUrl: `https://github.com/octocat/${cloneId}.git`,
    destinationPath: `/repo/${cloneId}`,
    phase: 'running',
    stage: 'connecting',
    percent: null,
    detail: null,
    error: null,
    projectId: null,
    startedAt: '2026-10-14T12:00:00.000Z',
    endedAt: null,
    sequence: 1,
    ...overrides
  }
}

function fakeBridge(initial: ProjectCloneSnapshot[]): {
  bridge: ClonesBridge
  emit: (clones: ProjectCloneSnapshot[]) => void
} {
  let listener: ((clones: ProjectCloneSnapshot[]) => void) | null = null
  const bridge: ClonesBridge = {
    listProjectClones: vi.fn(async () => initial),
    startProjectClone: vi.fn(async () => clone('started')),
    cancelProjectClone: vi.fn(async () => true),
    retryProjectClone: vi.fn(async () => true),
    dismissProjectClone: vi.fn(async () => true),
    onProjectClonesChanged: vi.fn(
      (next: Parameters<DesktopBridge['onProjectClonesChanged']>[0]) => {
        listener = next
        return () => {
          listener = null
        }
      }
    )
  }
  return { bridge, emit: (clones) => listener?.(clones) }
}

describe('createCloneStore', () => {
  it('loads the clones once and follows pushed changes', async () => {
    const { bridge, emit } = fakeBridge([clone('a')])
    const store = createCloneStore(() => bridge)

    await Promise.all([store.getState().load(), store.getState().load()])
    expect(store.getState().clones).toEqual([clone('a')])
    expect(bridge.listProjectClones).toHaveBeenCalledTimes(1)
    expect(bridge.onProjectClonesChanged).toHaveBeenCalledTimes(1)

    emit([clone('a', { phase: 'done', sequence: 2 })])
    expect(store.getState().clones[0]?.phase).toBe('done')
  })

  it('keeps a push that landed while the list was loading', async () => {
    const { bridge, emit } = fakeBridge([clone('a')])
    vi.mocked(bridge.listProjectClones).mockImplementationOnce(async () => {
      emit([clone('a', { stage: 'receiving', sequence: 3 })])
      return [clone('a')]
    })
    const store = createCloneStore(() => bridge)
    await store.getState().load()
    expect(store.getState().clones[0]?.stage).toBe('receiving')
  })

  it('starts a clone, lists it right away and remembers to open its project', async () => {
    const { bridge } = fakeBridge([])
    const store = createCloneStore(() => bridge)
    await store.getState().load()

    const started = await store
      .getState()
      .start({ remoteUrl: 'octocat/started', parentPath: '~/projects' })

    expect(bridge.startProjectClone).toHaveBeenCalledWith({
      remoteUrl: 'octocat/started',
      parentPath: '~/projects'
    })
    expect(store.getState().clones).toEqual([started])
    expect(store.getState().takeOpenOnDone('started')).toBe(true)
    expect(store.getState().takeOpenOnDone('started')).toBe(false)
  })

  it('never replaces a newer pushed snapshot with the start result', async () => {
    const { bridge, emit } = fakeBridge([])
    vi.mocked(bridge.startProjectClone).mockImplementationOnce(async () => {
      emit([clone('started', { stage: 'receiving', sequence: 5 })])
      return clone('started', { sequence: 1 })
    })
    const store = createCloneStore(() => bridge)
    await store.getState().load()
    await store.getState().start({ remoteUrl: 'octocat/started', parentPath: '~/projects' })
    expect(store.getState().clones).toEqual([clone('started', { stage: 'receiving', sequence: 5 })])
  })

  it('forwards cancel, retry and dismiss', async () => {
    const { bridge } = fakeBridge([clone('a')])
    const store = createCloneStore(() => bridge)
    await store.getState().cancel('a')
    await store.getState().retry('a')
    await store.getState().dismiss('a')
    expect(bridge.cancelProjectClone).toHaveBeenCalledWith('a')
    expect(bridge.retryProjectClone).toHaveBeenCalledWith('a')
    expect(bridge.dismissProjectClone).toHaveBeenCalledWith('a')
  })

  it('works without the desktop bridge', async () => {
    const store = createCloneStore(() => undefined)
    await store.getState().load()
    expect(store.getState().clones).toEqual([])
    await expect(
      store.getState().start({ remoteUrl: 'octocat/app', parentPath: '~/' })
    ).rejects.toThrow('Cloning is only available in the desktop app.')
  })
})
