import { describe, expect, it, vi } from 'vitest'

import type {
  ActiveWorkspaceSnapshot,
  DesktopBridge,
  WorkspaceSwitchPreview,
  WorkspaceSwitchResult
} from '@shared/contracts'
import { createActiveWorkspaceStore } from './activeWorkspaceStore'

type WorkspaceBridge = Pick<
  DesktopBridge,
  | 'getActiveWorkspace'
  | 'getActiveWorkspaceBusy'
  | 'previewWorkspaceSwitch'
  | 'switchWorkspace'
  | 'onActiveWorkspaceChange'
>

function preview(
  from: string | null,
  to: string | null,
  blockers: WorkspaceSwitchPreview['blockers'] = []
): WorkspaceSwitchPreview {
  return {
    from,
    to,
    closes: blockers.length > 0 ? [...blockers, 'browser'] : ['browser'],
    blockers,
    needsConfirm: blockers.length > 0
  }
}

/** A main process over one active workspace, with the switch preview each target gets. */
function fakeBridge(
  options: {
    active?: string | null
    busy?: boolean
    failures?: WorkspaceSwitchResult['failures']
  } = {}
): { bridge: WorkspaceBridge; push: (snapshot: ActiveWorkspaceSnapshot) => void } {
  let active = options.active ?? null
  let listener: ((snapshot: ActiveWorkspaceSnapshot) => void) | null = null
  const bridge: WorkspaceBridge = {
    getActiveWorkspace: vi.fn(async () => ({ activeProjectId: active })),
    getActiveWorkspaceBusy: vi.fn(async () => ({
      activeProjectId: active,
      busy: options.busy === true && active !== null ? (['devServer'] as const) : []
    })),
    previewWorkspaceSwitch: vi.fn(async (to: string | null) =>
      preview(active, to, options.busy === true ? ['devServer'] : [])
    ),
    switchWorkspace: vi.fn(async (to: string | null) => {
      active = to
      listener?.({ activeProjectId: to })
      return { activeProjectId: to, failures: options.failures ?? [] }
    }),
    onActiveWorkspaceChange: vi.fn((next) => {
      listener = next
      return () => {
        listener = null
      }
    })
  }
  return { bridge, push: (snapshot) => listener?.(snapshot) }
}

describe('createActiveWorkspaceStore.load', () => {
  it('reads the active workspace once and follows pushed changes', async () => {
    const { bridge, push } = fakeBridge({ active: 'web' })
    const store = createActiveWorkspaceStore(() => bridge)

    await Promise.all([store.getState().load(), store.getState().load()])
    expect(store.getState()).toMatchObject({ activeProjectId: 'web', loaded: true })
    expect(bridge.getActiveWorkspace).toHaveBeenCalledTimes(1)

    push({ activeProjectId: 'api' })
    expect(store.getState().activeProjectId).toBe('api')
  })

  it('loads as no workspace outside the desktop app', async () => {
    const store = createActiveWorkspaceStore(() => undefined)

    await store.getState().load()
    expect(store.getState()).toMatchObject({ activeProjectId: null, loaded: true })
  })
})

describe('createActiveWorkspaceStore.requestSwitch', () => {
  it('switches at once when nothing busy runs', async () => {
    const { bridge } = fakeBridge({ active: 'web' })
    const store = createActiveWorkspaceStore(() => bridge)
    await store.getState().load()

    await expect(store.getState().requestSwitch('api')).resolves.toBe(true)
    expect(bridge.switchWorkspace).toHaveBeenCalledWith('api')
    expect(store.getState()).toMatchObject({ activeProjectId: 'api', pending: null })
  })

  it('asks first when something busy runs, and cancelling changes nothing', async () => {
    const { bridge } = fakeBridge({ active: 'web', busy: true })
    const store = createActiveWorkspaceStore(() => bridge)
    await store.getState().load()

    const switched = store.getState().requestSwitch('api')
    await vi.waitFor(() =>
      expect(store.getState().pending).toEqual(preview('web', 'api', ['devServer']))
    )
    store.getState().cancelSwitch()

    await expect(switched).resolves.toBe(false)
    expect(bridge.switchWorkspace).not.toHaveBeenCalled()
    expect(store.getState()).toMatchObject({ activeProjectId: 'web', pending: null })
  })

  it('switches once the user confirms', async () => {
    const { bridge } = fakeBridge({ active: 'web', busy: true })
    const store = createActiveWorkspaceStore(() => bridge)
    await store.getState().load()

    const switched = store.getState().requestSwitch('api')
    await vi.waitFor(() => expect(store.getState().pending).not.toBeNull())
    store.getState().confirmSwitch()

    await expect(switched).resolves.toBe(true)
    expect(bridge.switchWorkspace).toHaveBeenCalledTimes(1)
    expect(store.getState()).toMatchObject({ activeProjectId: 'api', pending: null })
  })

  it('drops an unanswered question when another switch is requested', async () => {
    const { bridge } = fakeBridge({ active: 'web', busy: true })
    const store = createActiveWorkspaceStore(() => bridge)
    await store.getState().load()

    const first = store.getState().requestSwitch('api')
    await vi.waitFor(() => expect(store.getState().pending?.to).toBe('api'))
    const second = store.getState().requestSwitch('docs')

    await expect(first).resolves.toBe(false)
    await vi.waitFor(() => expect(store.getState().pending?.to).toBe('docs'))
    store.getState().confirmSwitch()
    await expect(second).resolves.toBe(true)
    expect(bridge.switchWorkspace).toHaveBeenCalledExactlyOnceWith('docs')
  })

  it('switches without asking once the user already saw what stops', async () => {
    const { bridge } = fakeBridge({ active: 'web', busy: true })
    const store = createActiveWorkspaceStore(() => bridge)
    await store.getState().load()

    await expect(store.getState().requestSwitch('api', { confirmed: true })).resolves.toBe(true)
    expect(bridge.switchWorkspace).toHaveBeenCalledExactlyOnceWith('api')
    expect(bridge.previewWorkspaceSwitch).not.toHaveBeenCalled()
    expect(store.getState()).toMatchObject({ activeProjectId: 'api', pending: null })
  })

  it('asks main nothing when the target is already active', async () => {
    const { bridge } = fakeBridge({ active: 'web', busy: true })
    const store = createActiveWorkspaceStore(() => bridge)
    await store.getState().load()

    await expect(store.getState().requestSwitch('web')).resolves.toBe(true)
    expect(bridge.previewWorkspaceSwitch).not.toHaveBeenCalled()
    expect(bridge.switchWorkspace).not.toHaveBeenCalled()
  })

  it('keeps the teardown steps that failed for the app to report', async () => {
    const failures = [{ step: 'devServer' as const, message: 'kill failed' }]
    const { bridge } = fakeBridge({ active: 'web', failures })
    const store = createActiveWorkspaceStore(() => bridge)
    await store.getState().load()

    await expect(store.getState().requestSwitch('api')).resolves.toBe(true)
    expect(store.getState().failures).toEqual({ projectId: 'web', failures })
    store.getState().dismissFailures()
    expect(store.getState().failures).toBeNull()
  })

  it('reports a refused switch and stays where it was', async () => {
    const { bridge } = fakeBridge({ active: 'web' })
    bridge.switchWorkspace = vi.fn(async () => {
      throw new Error("Error invoking remote method 'x': Error: Project not found")
    })
    const store = createActiveWorkspaceStore(() => bridge)
    await store.getState().load()
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(store.getState().requestSwitch('gone')).resolves.toBe(false)
    expect(store.getState()).toMatchObject({
      activeProjectId: 'web',
      error: 'Project not found'
    })
    error.mockRestore()
  })
})

describe('createActiveWorkspaceStore.previewSwitch', () => {
  it("returns main's preview of leaving the active workspace for a target", async () => {
    const { bridge } = fakeBridge({ active: 'web', busy: true })
    const store = createActiveWorkspaceStore(() => bridge)

    await expect(store.getState().previewSwitch('api')).resolves.toEqual(
      preview('web', 'api', ['devServer'])
    )
    expect(bridge.switchWorkspace).not.toHaveBeenCalled()
    expect(store.getState().pending).toBeNull()
  })

  it('has no preview outside the desktop app', async () => {
    const store = createActiveWorkspaceStore(() => undefined)

    await expect(store.getState().previewSwitch('api')).resolves.toBeNull()
  })
})

describe('createActiveWorkspaceStore.readBusy', () => {
  it("returns main's reading of the active workspace's busy work, previewing nothing", async () => {
    const { bridge } = fakeBridge({ active: 'web', busy: true })
    const store = createActiveWorkspaceStore(() => bridge)

    await expect(store.getState().readBusy()).resolves.toEqual({
      activeProjectId: 'web',
      busy: ['devServer']
    })
    expect(bridge.previewWorkspaceSwitch).not.toHaveBeenCalled()
    expect(bridge.switchWorkspace).not.toHaveBeenCalled()
  })

  it('reads nothing outside the desktop app', async () => {
    const store = createActiveWorkspaceStore(() => undefined)

    await expect(store.getState().readBusy()).resolves.toBeNull()
  })
})

describe('createActiveWorkspaceStore.previewRemoval', () => {
  it('previews a switch to none when removing the active workspace', async () => {
    const { bridge } = fakeBridge({ active: 'web', busy: true })
    const store = createActiveWorkspaceStore(() => bridge)

    await expect(store.getState().previewRemoval('web')).resolves.toEqual(
      preview('web', null, ['devServer'])
    )
    expect(bridge.previewWorkspaceSwitch).toHaveBeenCalledWith(null)
    expect(bridge.switchWorkspace).not.toHaveBeenCalled()
    expect(store.getState()).toMatchObject({ activeProjectId: 'web', pending: null })
  })

  it('previews nothing when removing an inactive workspace', async () => {
    const { bridge } = fakeBridge({ active: 'web', busy: true })
    const store = createActiveWorkspaceStore(() => bridge)

    await expect(store.getState().previewRemoval('api')).resolves.toBeNull()
    expect(bridge.previewWorkspaceSwitch).not.toHaveBeenCalled()
    expect(store.getState().activeProjectId).toBe('web')
  })
})
