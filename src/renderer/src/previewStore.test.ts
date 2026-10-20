import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  detachedPreviewState,
  type PreviewShortcutEvent,
  type PreviewState
} from '@shared/contracts/preview'
import { createPreviewStore, subscribePreviewShortcuts, type PreviewBridge } from './previewStore'

function page(overrides: Partial<PreviewState> = {}): PreviewState {
  return {
    ...detachedPreviewState('project-1'),
    attached: true,
    url: 'http://localhost:5173/',
    title: 'App',
    ...overrides
  }
}

class FakeBridge implements PreviewBridge {
  stateListeners = new Set<(state: PreviewState) => void>()
  shortcutListeners = new Set<(event: PreviewShortcutEvent) => void>()
  current = page()

  registerPreview = vi.fn<PreviewBridge['registerPreview']>(async () => this.current)
  getPreviewState = vi.fn<PreviewBridge['getPreviewState']>(async () => this.current)
  getPreviewPartition = vi.fn<PreviewBridge['getPreviewPartition']>(
    async () => 'persist:dbrowser-preview-0123456789abcdef'
  )
  navigatePreview = vi.fn<PreviewBridge['navigatePreview']>(async () => this.current)
  goBackPreview = vi.fn<PreviewBridge['goBackPreview']>(async () => this.current)
  goForwardPreview = vi.fn<PreviewBridge['goForwardPreview']>(async () => this.current)
  reloadPreview = vi.fn<PreviewBridge['reloadPreview']>(async () => this.current)
  hardReloadPreview = vi.fn<PreviewBridge['hardReloadPreview']>(async () => this.current)
  zoomInPreview = vi.fn<PreviewBridge['zoomInPreview']>(async () => this.current)
  zoomOutPreview = vi.fn<PreviewBridge['zoomOutPreview']>(async () => this.current)
  resetPreviewZoom = vi.fn<PreviewBridge['resetPreviewZoom']>(async () => this.current)
  openPreviewDevTools = vi.fn<PreviewBridge['openPreviewDevTools']>(async () => this.current)
  onPreviewState = vi.fn((listener: (state: PreviewState) => void) => {
    this.stateListeners.add(listener)
    return () => this.stateListeners.delete(listener)
  })
  onPreviewShortcut = vi.fn((listener: (event: PreviewShortcutEvent) => void) => {
    this.shortcutListeners.add(listener)
    return () => this.shortcutListeners.delete(listener)
  })

  push(state: unknown): void {
    for (const listener of this.stateListeners) listener(state as PreviewState)
  }

  pushShortcut(event: unknown): void {
    for (const listener of this.shortcutListeners) listener(event as PreviewShortcutEvent)
  }
}

let bridge: FakeBridge

beforeEach(() => {
  bridge = new FakeBridge()
})

describe('previewStore', () => {
  it('registers a guest and follows its pushed state', async () => {
    const store = createPreviewStore(() => bridge)
    await expect(store.getState().registerPreview('project-1', 7)).resolves.toBe(true)
    expect(bridge.registerPreview).toHaveBeenCalledWith({
      projectId: 'project-1',
      webContentsId: 7
    })
    expect(store.getState().projects['project-1']?.state.url).toBe('http://localhost:5173/')

    bridge.push(page({ url: 'http://localhost:5173/a', canGoBack: true }))
    expect(store.getState().projects['project-1']?.state).toMatchObject({
      url: 'http://localhost:5173/a',
      canGoBack: true
    })
    expect(bridge.onPreviewState).toHaveBeenCalledTimes(1)
  })

  it('ignores malformed pushes', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const store = createPreviewStore(() => bridge)
    await store.getState().loadPreview('project-1')
    const before = store.getState().projects
    bridge.push({ projectId: 'project-1', url: 7 })
    expect(store.getState().projects).toBe(before)
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('keeps an error when registration fails, and clears it on success', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const store = createPreviewStore(() => bridge)
    bridge.registerPreview.mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'desktop:preview-register-webview': PreviewServiceError: This browser view cannot be registered."
      )
    )
    await expect(store.getState().registerPreview('project-1', 7)).resolves.toBe(false)
    expect(store.getState().projects['project-1']?.error).toBe(
      'This browser view cannot be registered.'
    )
    await store.getState().registerPreview('project-1', 7)
    expect(store.getState().projects['project-1']?.error).toBeNull()
    warn.mockRestore()
  })

  it('reads the partition main minted for a project', async () => {
    const store = createPreviewStore(() => bridge)
    await expect(store.getState().loadPartition('project-1')).resolves.toBe(
      'persist:dbrowser-preview-0123456789abcdef'
    )
    expect(bridge.getPreviewPartition).toHaveBeenCalledWith({ projectId: 'project-1' })
    expect(store.getState().projects['project-1']?.error ?? null).toBeNull()
  })

  it('refuses a partition that is not a preview partition, keeping the error', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const store = createPreviewStore(() => bridge)
    bridge.getPreviewPartition.mockResolvedValueOnce('persist:other')
    await expect(store.getState().loadPartition('project-1')).resolves.toBeNull()
    expect(store.getState().projects['project-1']?.error).toBe(
      'The browser received an invalid partition.'
    )

    bridge.getPreviewPartition.mockRejectedValueOnce(
      new Error("Error invoking remote method 'desktop:preview-partition': Error: Unknown project.")
    )
    await expect(store.getState().loadPartition('project-1')).resolves.toBeNull()
    expect(store.getState().projects['project-1']?.error).toBe('Unknown project.')
  })

  it('keeps a pushed state newer than an answer still in flight', async () => {
    const store = createPreviewStore(() => bridge)
    await store.getState().loadPreview('project-1')
    let answer: (value: PreviewState) => void = () => {}
    bridge.reloadPreview.mockImplementationOnce(
      () => new Promise<PreviewState>((resolve) => (answer = resolve))
    )
    const reloading = store.getState().reload('project-1')
    bridge.push(page({ loading: true }))
    answer(page({ loading: false }))
    await reloading
    expect(store.getState().projects['project-1']?.state.loading).toBe(true)
  })

  it('runs every action with the project id only', async () => {
    const store = createPreviewStore(() => bridge)
    const { getState } = store
    await getState().navigatePreview('project-1', 'http://localhost:3000/')
    expect(bridge.navigatePreview).toHaveBeenCalledWith({
      projectId: 'project-1',
      url: 'http://localhost:3000/'
    })
    const actions = [
      [getState().goBack, bridge.goBackPreview],
      [getState().goForward, bridge.goForwardPreview],
      [getState().reload, bridge.reloadPreview],
      [getState().hardReload, bridge.hardReloadPreview],
      [getState().zoomIn, bridge.zoomInPreview],
      [getState().zoomOut, bridge.zoomOutPreview],
      [getState().resetZoom, bridge.resetPreviewZoom],
      [getState().openDevTools, bridge.openPreviewDevTools]
    ] as const
    for (const [action, call] of actions) {
      await action('project-1')
      expect(call).toHaveBeenCalledWith({ projectId: 'project-1' })
    }
  })

  it('folds an action answer into the project state', async () => {
    const store = createPreviewStore(() => bridge)
    bridge.current = page({ zoomFactor: 1.1 })
    await store.getState().zoomIn('project-1')
    expect(store.getState().projects['project-1']?.state.zoomFactor).toBe(1.1)
  })

  it('rejects a failed action with a clean message', async () => {
    const store = createPreviewStore(() => bridge)
    bridge.navigatePreview.mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'desktop:preview-navigate': PreviewServiceError: Only http and https pages can be opened."
      )
    )
    await expect(store.getState().navigatePreview('project-1', 'file:///x')).rejects.toThrow(
      /^Only http and https pages can be opened\.$/
    )
  })

  it('rejects actions outside the desktop app', async () => {
    const store = createPreviewStore(() => undefined)
    await expect(store.getState().reload('project-1')).rejects.toThrow(
      'The browser is only available in the desktop app.'
    )
    await expect(store.getState().registerPreview('project-1', 7)).resolves.toBe(false)
  })

  it('forgets a removed project and the state main pushes for it afterwards', async () => {
    const store = createPreviewStore(() => bridge)
    await store.getState().loadPreview('project-1')
    store.getState().forgetProject('project-1')
    expect(store.getState().projects['project-1']).toBeUndefined()
    bridge.push(detachedPreviewState('project-1'))
    expect(store.getState().projects['project-1']).toBeUndefined()
  })
})

describe('subscribePreviewShortcuts', () => {
  it('relays decoded shortcut commands and drops malformed ones', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const listener = vi.fn()
    const unsubscribe = subscribePreviewShortcuts(listener, () => bridge)
    bridge.pushShortcut({ projectId: 'project-1', command: 'sidebar.toggle', extra: 1 })
    bridge.pushShortcut({ projectId: 'project-1', command: 'app.quit' })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith({ projectId: 'project-1', command: 'sidebar.toggle' })
    expect(warn).toHaveBeenCalledTimes(1)
    unsubscribe()
    bridge.pushShortcut({ projectId: 'project-1', command: 'sidebar.toggle' })
    expect(listener).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('does nothing outside the desktop app', () => {
    const unsubscribe = subscribePreviewShortcuts(vi.fn(), () => undefined)
    expect(() => unsubscribe()).not.toThrow()
  })
})
