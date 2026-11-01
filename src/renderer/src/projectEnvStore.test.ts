import { beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  ProjectEnvEntry,
  ProjectEnvProjectInput,
  ProjectEnvSnapshot,
  ProjectSecretKeyInput,
  SetProjectEnvFileValueInput,
  SetProjectEnvOverridesInput,
  SetProjectSecretInput
} from '@shared/contracts/projectEnv'
import { createProjectEnvStore, type ProjectEnvBridge } from './projectEnvStore'

function snapshot(overrides: Partial<ProjectEnvSnapshot> = {}): ProjectEnvSnapshot {
  return {
    projectId: 'project-1',
    files: [],
    overrides: [],
    secrets: [],
    secretsAvailable: true,
    inheritedKeys: [],
    ...overrides
  }
}

interface Deferred<T> {
  readonly promise: Promise<T>
  resolve: (value: T) => void
  reject: (cause: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {}
  let reject: (cause: unknown) => void = () => {}
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

class FakeBridge implements ProjectEnvBridge {
  current = snapshot()
  secretValues = new Map<string, string>()
  /** When set, the next read waits on it. */
  nextRead: Deferred<ProjectEnvSnapshot> | null = null
  failWith: Error | null = null

  getProjectEnv = vi.fn(async (input: ProjectEnvProjectInput) => {
    if (this.failWith) throw this.failWith
    if (this.nextRead) {
      const read = this.nextRead
      this.nextRead = null
      return read.promise
    }
    return { ...this.current, projectId: input.projectId }
  })
  setProjectEnvFileValue = vi.fn(async (input: SetProjectEnvFileValueInput) => {
    if (this.failWith) throw this.failWith
    const entries: ProjectEnvEntry[] =
      input.value === null ? [] : [{ key: input.key, value: input.value }]
    this.current = {
      ...this.current,
      files: [{ name: input.name, entries, raw: '', gitIgnored: true, likelySecret: false }]
    }
    return this.current
  })
  setProjectEnvOverrides = vi.fn(async (input: SetProjectEnvOverridesInput) => {
    if (this.failWith) throw this.failWith
    this.current = { ...this.current, overrides: [...input.entries] }
    return this.current
  })
  setProjectSecret = vi.fn(async (input: SetProjectSecretInput) => {
    if (this.failWith) throw this.failWith
    this.secretValues.set(input.key, input.value)
    this.current = {
      ...this.current,
      secrets: [...this.secretValues.keys()].map((key) => ({ key }))
    }
    return this.current
  })
  deleteProjectSecret = vi.fn(async (input: ProjectSecretKeyInput) => {
    this.secretValues.delete(input.key)
    this.current = {
      ...this.current,
      secrets: [...this.secretValues.keys()].map((key) => ({ key }))
    }
    return this.current
  })
  revealProjectSecret = vi.fn(async (input: ProjectSecretKeyInput) => {
    return this.secretValues.get(input.key) ?? null
  })
}

let bridge: FakeBridge
let devServerRun: number

function setup(): ReturnType<typeof createProjectEnvStore> {
  return createProjectEnvStore(() => bridge, { readDevServerRun: () => devServerRun })
}

beforeEach(() => {
  bridge = new FakeBridge()
  devServerRun = 0
})

describe('projectEnvStore', () => {
  it('loads a snapshot, and records a failed read until a retry succeeds', async () => {
    const store = setup()
    bridge.failWith = new Error("Error invoking remote method 'x': Error: Project not found")
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await store.getState().loadProjectEnv('project-1')
    expect(store.getState().projects['project-1']).toMatchObject({
      snapshot: null,
      loadError: 'Project not found'
    })

    bridge.failWith = null
    await store.getState().loadProjectEnv('project-1')
    expect(store.getState().projects['project-1']).toMatchObject({
      snapshot: snapshot(),
      loadError: null
    })
    warn.mockRestore()
  })

  it('applies the snapshot a write answers, marking the action pending meanwhile', async () => {
    const store = setup()
    await store.getState().loadProjectEnv('project-1')

    const writing = store.getState().setFileValue('project-1', '.env', 'API_URL', 'http://x')
    expect(store.getState().projects['project-1']?.pending).toEqual(['file:.env:API_URL'])
    await writing

    expect(bridge.setProjectEnvFileValue).toHaveBeenCalledWith({
      projectId: 'project-1',
      name: '.env',
      key: 'API_URL',
      value: 'http://x'
    })
    expect(store.getState().projects['project-1']).toMatchObject({
      pending: [],
      snapshot: { files: [{ name: '.env', entries: [{ key: 'API_URL', value: 'http://x' }] }] }
    })
  })

  it('records a failed action by name, without the value, and clears it on retry', async () => {
    const store = setup()
    bridge.failWith = new Error("Error invoking remote method 'x': Error: no encryption")

    await expect(store.getState().setSecret('project-1', 'TOKEN', 'dummy-secret')).rejects.toThrow(
      'no encryption'
    )
    expect(store.getState().projects['project-1']).toMatchObject({
      pending: [],
      errors: { 'secret:TOKEN': 'no encryption' }
    })
    expect(JSON.stringify(store.getState())).not.toContain('dummy-secret')

    bridge.failWith = null
    await store.getState().setSecret('project-1', 'TOKEN', 'dummy-secret')
    expect(store.getState().projects['project-1']?.errors).toEqual({})
  })

  it('reveals a secret to the caller without keeping it in the store', async () => {
    const store = setup()
    await store.getState().setSecret('project-1', 'TOKEN', 'dummy-secret')

    await expect(store.getState().revealSecret('project-1', 'TOKEN')).resolves.toBe('dummy-secret')
    expect(JSON.stringify(store.getState())).not.toContain('dummy-secret')
  })

  it('remembers the dev server run during which overrides or secrets changed', async () => {
    const store = setup()
    await store.getState().loadProjectEnv('project-1')
    expect(store.getState().projects['project-1']?.changedDuringRun).toBeNull()

    devServerRun = 2
    await store.getState().setFileValue('project-1', '.env', 'A', '1')
    // File edits are read by Vite itself: they never need a restart from here.
    expect(store.getState().projects['project-1']?.changedDuringRun).toBeNull()

    await store.getState().setOverrides('project-1', [{ key: 'A', value: '1' }])
    expect(store.getState().projects['project-1']?.changedDuringRun).toBe(2)

    devServerRun = 3
    await store.getState().deleteSecret('project-1', 'TOKEN')
    expect(store.getState().projects['project-1']?.changedDuringRun).toBe(3)
  })

  it('ignores a read that answers after a later write', async () => {
    const store = setup()
    const read = deferred<ProjectEnvSnapshot>()
    bridge.nextRead = read

    const loading = store.getState().loadProjectEnv('project-1')
    await store.getState().setOverrides('project-1', [{ key: 'A', value: 'new' }])
    read.resolve(snapshot({ overrides: [{ key: 'A', value: 'old' }] }))
    await loading

    expect(store.getState().projects['project-1']?.snapshot?.overrides).toEqual([
      { key: 'A', value: 'new' }
    ])
  })

  it('refreshes a loaded project once per call, skipping while a read is in flight', async () => {
    const store = setup()
    store.getState().refreshProjectEnv('project-1')
    // Never loaded: the page loads it, not a focus.
    expect(bridge.getProjectEnv).not.toHaveBeenCalled()

    await store.getState().loadProjectEnv('project-1')
    const read = deferred<ProjectEnvSnapshot>()
    bridge.nextRead = read
    store.getState().refreshProjectEnv('project-1')
    store.getState().refreshProjectEnv('project-1')
    expect(bridge.getProjectEnv).toHaveBeenCalledTimes(2)

    read.resolve(snapshot({ overrides: [{ key: 'FROM_IDE', value: '1' }] }))
    await vi.waitFor(() =>
      expect(store.getState().projects['project-1']?.snapshot?.overrides).toEqual([
        { key: 'FROM_IDE', value: '1' }
      ])
    )
  })

  it("forgets a removed project's state", async () => {
    const store = setup()
    await store.getState().loadProjectEnv('project-1')

    store.getState().forgetProject('project-1')

    expect(store.getState().projects['project-1']).toBeUndefined()
  })
})
