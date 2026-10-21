import { EventEmitter } from 'node:events'
import type { Session, WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'

import type { PreviewShortcutEvent, PreviewState } from '@shared/contracts'
import { MAX_PREVIEW_TITLE_LENGTH } from '@shared/contracts/preview'
import { DEFAULT_RESOLVED_KEYBINDINGS } from '@shared/keybindings'
import {
  createPreviewService,
  nextZoomFactor,
  PreviewServiceError,
  type PreviewService
} from './previewService'
import { previewPartitionFor } from './webviewSecurity'

class FakeEvent {
  defaultPrevented = false
  preventDefault(): void {
    this.defaultPrevented = true
  }
}

class FakeGuest extends EventEmitter {
  destroyed = false
  url = ''
  title = ''
  loadingMainFrame = false
  back = false
  forward = false
  zoomFactor = 1
  devToolsOpened = false
  ignoreMenuShortcuts = false
  readonly loadURL = vi.fn(async (url: string) => {
    this.url = url
  })
  readonly reload = vi.fn()
  readonly reloadIgnoringCache = vi.fn()
  readonly openDevTools = vi.fn(() => {
    this.devToolsOpened = true
  })
  readonly devToolsFocus = vi.fn()
  readonly navigationHistory = {
    canGoBack: (): boolean => this.back,
    canGoForward: (): boolean => this.forward,
    goBack: vi.fn(),
    goForward: vi.fn()
  }

  constructor(
    readonly id: number,
    readonly hostWebContents: unknown,
    readonly session: unknown,
    private readonly type = 'webview'
  ) {
    super()
  }

  getType(): string {
    return this.type
  }
  isDestroyed(): boolean {
    return this.destroyed
  }
  getURL(): string {
    return this.url
  }
  getTitle(): string {
    return this.title
  }
  isLoadingMainFrame(): boolean {
    return this.loadingMainFrame
  }
  setZoomFactor(factor: number): void {
    this.zoomFactor = factor
  }
  setIgnoreMenuShortcuts(ignore: boolean): void {
    this.ignoreMenuShortcuts = ignore
  }
  isDevToolsOpened(): boolean {
    return this.devToolsOpened
  }
  get devToolsWebContents(): { focus: () => void } | null {
    return this.devToolsOpened ? { focus: this.devToolsFocus } : null
  }
  destroy(): void {
    this.destroyed = true
    this.emit('destroyed')
  }
}

interface GuestOptions {
  readonly host?: unknown
  readonly type?: string
}

interface Context {
  readonly service: PreviewService
  readonly host: WebContents
  readonly addGuest: (id: number, projectId: string, extra?: GuestOptions) => FakeGuest
  readonly states: PreviewState[]
  readonly shortcuts: Array<{ event: PreviewShortcutEvent; host: unknown }>
  readonly known: Set<string>
}

function setup(options: { known?: string[] } = {}): Context {
  const known = new Set(options.known ?? ['project-1', 'project-2'])
  const host = { id: 1, isDestroyed: () => false }
  const sessions = new Map<string, object>()
  const sessionFor = (partition: string): Session => {
    let session = sessions.get(partition)
    if (!session) {
      session = { partition }
      sessions.set(partition, session)
    }
    return session as Session
  }
  const guests = new Map<number, FakeGuest>()
  const addGuest = (id: number, projectId: string, extra: GuestOptions = {}): FakeGuest => {
    const guest = new FakeGuest(
      id,
      extra.host ?? host,
      sessionFor(previewPartitionFor(projectId)),
      extra.type
    )
    guests.set(id, guest)
    return guest
  }
  const states: PreviewState[] = []
  const shortcuts: Array<{ event: PreviewShortcutEvent; host: unknown }> = []
  const service = createPreviewService({
    fromId: (id) => (guests.get(id) as unknown as WebContents | undefined) ?? null,
    sessionFor,
    isKnownProject: (projectId) => known.has(projectId),
    emit: (state) => states.push(state),
    emitShortcut: (event, target) => shortcuts.push({ event, host: target }),
    platform: 'darwin',
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS
  })
  const hostContents = host as unknown as WebContents
  return { service, host: hostContents, addGuest, states, shortcuts, known }
}

const last = <T>(items: T[]): T | undefined => items[items.length - 1]

/** A context with project-1's guest (id 7) registered. */
async function registered(): Promise<Context & { readonly guest: FakeGuest }> {
  const context = setup()
  const guest = context.addGuest(7, 'project-1')
  await context.service.register({ projectId: 'project-1', webContentsId: 7 }, context.host)
  return { ...context, guest }
}

describe('nextZoomFactor', () => {
  it('steps along the Chrome zoom ladder and clamps at its ends', () => {
    expect(nextZoomFactor(1, 'in')).toBe(1.1)
    expect(nextZoomFactor(1, 'out')).toBe(0.9)
    expect(nextZoomFactor(1.05, 'in')).toBe(1.1)
    expect(nextZoomFactor(1.05, 'out')).toBe(0.9)
    expect(nextZoomFactor(5, 'in')).toBe(5)
    expect(nextZoomFactor(0.25, 'out')).toBe(0.25)
  })
})

describe('createPreviewService register', () => {
  it('accepts an attached guest of the asking window on the project partition', async () => {
    const { service, host, addGuest, states } = setup()
    const guest = addGuest(7, 'project-1')
    guest.url = 'http://localhost:5173/'
    guest.title = 'App'
    const state = await service.register({ projectId: 'project-1', webContentsId: 7 }, host)
    expect(state).toMatchObject({
      projectId: 'project-1',
      attached: true,
      url: 'http://localhost:5173/',
      title: 'App',
      zoomFactor: 1
    })
    expect(last(states)).toEqual(state)
  })

  interface Refusal {
    readonly webContentsId?: number
    readonly destroyed?: boolean
    readonly type?: string
    readonly host?: unknown
    readonly project?: string
  }

  it.each<[string, Refusal]>([
    ['an unknown webContents id', { webContentsId: 99 }],
    ['a destroyed guest', { destroyed: true }],
    ['a contents that is not a webview', { type: 'window' }],
    ['a guest of another window', { host: { id: 2 } }],
    ['a guest on another project partition', { project: 'project-2' }]
  ])('refuses %s', async (_label, refusal) => {
    const { service, host, addGuest, states } = setup()
    const guest = addGuest(7, refusal.project ?? 'project-1', refusal)
    guest.destroyed = refusal.destroyed === true
    await expect(
      service.register({ projectId: 'project-1', webContentsId: refusal.webContentsId ?? 7 }, host)
    ).rejects.toMatchObject({ name: 'PreviewServiceError', code: 'GUEST_REFUSED' })
    expect(guest.listenerCount('did-navigate')).toBe(0)
    expect(states).toEqual([])
  })

  it('refuses an unknown project', async () => {
    const { service, host, addGuest } = setup({ known: [] })
    addGuest(7, 'project-1')
    const error = await service
      .register({ projectId: 'project-1', webContentsId: 7 }, host)
      .catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(PreviewServiceError)
    expect(error).toMatchObject({ code: 'UNKNOWN_PROJECT' })
  })

  it('replaces a previous guest and drops its listeners', async () => {
    const { service, host, addGuest, states } = setup()
    const first = addGuest(7, 'project-1')
    const second = addGuest(8, 'project-1')
    await service.register({ projectId: 'project-1', webContentsId: 7 }, host)
    await service.register({ projectId: 'project-1', webContentsId: 8 }, host)
    expect(first.listenerCount('did-navigate')).toBe(0)
    expect(first.listenerCount('before-input-event')).toBe(0)
    expect(second.listenerCount('did-navigate')).toBe(1)

    const count = states.length
    first.url = 'http://stale/'
    first.emit('did-navigate', new FakeEvent(), 'http://stale/')
    first.destroy()
    expect(states.length).toBe(count)
    expect(service.getState({ projectId: 'project-1' }).attached).toBe(true)
  })

  it('does not duplicate listeners when the same guest registers again', async () => {
    const { service, host, addGuest } = setup()
    const guest = addGuest(7, 'project-1')
    await service.register({ projectId: 'project-1', webContentsId: 7 }, host)
    await service.zoomIn({ projectId: 'project-1' })
    guest.zoomFactor = 1
    await service.register({ projectId: 'project-1', webContentsId: 7 }, host)
    expect(guest.listenerCount('did-navigate')).toBe(1)
    expect(guest.zoomFactor).toBe(1.1)
  })

  it('pushes a detached state when the guest is destroyed', async () => {
    const { service, host, addGuest, states } = setup()
    const guest = addGuest(7, 'project-1')
    await service.register({ projectId: 'project-1', webContentsId: 7 }, host)
    await service.zoomIn({ projectId: 'project-1' })
    guest.destroy()
    expect(last(states)).toMatchObject({ attached: false, url: '', zoomFactor: 1.1 })
    await expect(service.reload({ projectId: 'project-1' })).rejects.toMatchObject({
      code: 'NOT_REGISTERED'
    })
  })
})

describe('createPreviewService navigation state', () => {
  it('follows main-frame navigations, titles and loading', async () => {
    const { guest, states } = await registered()
    guest.loadingMainFrame = true
    guest.emit('did-start-loading')
    expect(last(states)).toMatchObject({ loading: true })

    guest.url = 'http://localhost:5173/a'
    guest.back = true
    guest.emit('did-navigate', new FakeEvent(), guest.url, 200, 'OK')
    guest.title = 'A'
    guest.emit('page-title-updated', new FakeEvent(), 'A', true)
    guest.loadingMainFrame = false
    guest.emit('did-stop-loading')
    expect(last(states)).toMatchObject({
      url: 'http://localhost:5173/a',
      title: 'A',
      loading: false,
      canGoBack: true,
      canGoForward: false
    })

    guest.url = 'http://localhost:5173/a#b'
    guest.emit('did-navigate-in-page', new FakeEvent(), guest.url, true)
    expect(last(states)?.url).toBe('http://localhost:5173/a#b')
  })

  it('ignores in-page navigations of subframes', async () => {
    const { guest, states } = await registered()
    const count = states.length
    guest.url = 'http://changed/'
    guest.emit('did-navigate-in-page', new FakeEvent(), 'http://frame/#x', false)
    expect(states.length).toBe(count)
  })

  it('pushes only changes', async () => {
    const { guest, states } = await registered()
    const count = states.length
    guest.emit('did-stop-loading')
    guest.emit('did-stop-loading')
    expect(states.length).toBe(count)
  })

  it('truncates long titles', async () => {
    const { guest, states } = await registered()
    guest.title = 'x'.repeat(5000)
    guest.emit('page-title-updated', new FakeEvent(), guest.title, true)
    expect(last(states)?.title.length).toBe(1024)
  })

  it('keeps a main-frame load failure until a new load starts, ignoring aborts and subframes', async () => {
    const { guest, states } = await registered()
    guest.emit('did-fail-load', new FakeEvent(), -3, 'ERR_ABORTED', 'http://a/', true)
    guest.emit('did-fail-load', new FakeEvent(), -102, 'ERR_CONNECTION_REFUSED', 'http://f/', false)
    expect(last(states)?.failure).toBeNull()

    guest.emit('did-fail-load', new FakeEvent(), -102, 'ERR_CONNECTION_REFUSED', 'http://a/', true)
    guest.emit('did-stop-loading')
    expect(last(states)?.failure).toEqual({
      url: 'http://a/',
      code: -102,
      description: 'ERR_CONNECTION_REFUSED'
    })

    guest.emit('did-start-loading')
    expect(last(states)?.failure).toBeNull()
  })

  it('marks a crash and clears it on the next successful navigation', async () => {
    const { guest, states } = await registered()
    guest.emit('render-process-gone', new FakeEvent(), { reason: 'crashed', exitCode: 1 })
    expect(last(states)).toMatchObject({ crashed: true })
    guest.url = 'http://localhost:5173/'
    guest.emit('did-navigate', new FakeEvent(), guest.url, 200, 'OK')
    expect(last(states)).toMatchObject({ crashed: false })
  })

  it('re-applies the project zoom after a navigation', async () => {
    const { service, guest } = await registered()
    await service.zoomIn({ projectId: 'project-1' })
    guest.zoomFactor = 1
    guest.emit('did-navigate', new FakeEvent(), 'http://other/', 200, 'OK')
    expect(guest.zoomFactor).toBe(1.1)
  })
})

describe('createPreviewService actions', () => {
  it('loads only http(s) URLs', async () => {
    const { service, guest } = await registered()
    await service.navigate({ projectId: 'project-1', url: 'http://localhost:3000/' })
    expect(guest.loadURL).toHaveBeenCalledWith('http://localhost:3000/')
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'localhost:3000',
      'about:blank'
    ]) {
      await expect(service.navigate({ projectId: 'project-1', url })).rejects.toMatchObject({
        code: 'INVALID_URL'
      })
    }
    expect(guest.loadURL).toHaveBeenCalledTimes(1)
  })

  it('reloads when navigating to the current URL', async () => {
    const { service, guest } = await registered()
    guest.url = 'http://localhost:3000/'
    await service.navigate({ projectId: 'project-1', url: 'http://localhost:3000/' })
    expect(guest.reload).toHaveBeenCalledTimes(1)
    expect(guest.loadURL).not.toHaveBeenCalled()
  })

  it('does not reject when a load fails (the failure is pushed instead)', async () => {
    const { service, guest } = await registered()
    guest.loadURL.mockRejectedValueOnce(new Error('ERR_CONNECTION_REFUSED'))
    await expect(
      service.navigate({ projectId: 'project-1', url: 'http://localhost:1/' })
    ).resolves.toMatchObject({ projectId: 'project-1' })
  })

  it('goes back and forward only when the history allows it', async () => {
    const { service, guest } = await registered()
    await service.goBack({ projectId: 'project-1' })
    await service.goForward({ projectId: 'project-1' })
    expect(guest.navigationHistory.goBack).not.toHaveBeenCalled()
    expect(guest.navigationHistory.goForward).not.toHaveBeenCalled()
    guest.back = true
    guest.forward = true
    await service.goBack({ projectId: 'project-1' })
    await service.goForward({ projectId: 'project-1' })
    expect(guest.navigationHistory.goBack).toHaveBeenCalledTimes(1)
    expect(guest.navigationHistory.goForward).toHaveBeenCalledTimes(1)
  })

  it('reloads, hard reloads and opens detached DevTools (focusing them when open)', async () => {
    const { service, guest } = await registered()
    await service.reload({ projectId: 'project-1' })
    await service.hardReload({ projectId: 'project-1' })
    expect(guest.reload).toHaveBeenCalledTimes(1)
    expect(guest.reloadIgnoringCache).toHaveBeenCalledTimes(1)
    await service.openDevTools({ projectId: 'project-1' })
    expect(guest.openDevTools).toHaveBeenCalledWith({ mode: 'detach' })
    await service.openDevTools({ projectId: 'project-1' })
    expect(guest.openDevTools).toHaveBeenCalledTimes(1)
    expect(guest.devToolsFocus).toHaveBeenCalledTimes(1)
  })

  it('zooms per project, applies it to the guest and pushes it', async () => {
    const { service, guest, states } = await registered()
    await service.zoomIn({ projectId: 'project-1' })
    const zoomed = await service.zoomIn({ projectId: 'project-1' })
    expect(zoomed.zoomFactor).toBe(1.25)
    expect(guest.zoomFactor).toBe(1.25)
    expect(last(states)?.zoomFactor).toBe(1.25)
    expect((await service.zoomOut({ projectId: 'project-1' })).zoomFactor).toBe(1.1)
    expect((await service.resetZoom({ projectId: 'project-1' })).zoomFactor).toBe(1)
    expect(service.getState({ projectId: 'project-2' }).zoomFactor).toBe(1)
  })

  it('keeps the zoom of a project without a guest and applies it on register', async () => {
    const { service, host, addGuest, states } = setup()
    expect((await service.zoomOut({ projectId: 'project-1' })).zoomFactor).toBe(0.9)
    expect(last(states)).toMatchObject({ attached: false, zoomFactor: 0.9 })
    const guest = addGuest(7, 'project-1')
    await service.register({ projectId: 'project-1', webContentsId: 7 }, host)
    expect(guest.zoomFactor).toBe(0.9)
  })

  it('refuses page actions without a registered guest', async () => {
    const { service } = setup()
    for (const action of [
      () => service.navigate({ projectId: 'project-1', url: 'http://a/' }),
      () => service.goBack({ projectId: 'project-1' }),
      () => service.goForward({ projectId: 'project-1' }),
      () => service.reload({ projectId: 'project-1' }),
      () => service.hardReload({ projectId: 'project-1' }),
      () => service.openDevTools({ projectId: 'project-1' })
    ]) {
      await expect(action()).rejects.toMatchObject({ code: 'NOT_REGISTERED' })
    }
    expect(service.getState({ projectId: 'project-1' })).toMatchObject({ attached: false })
  })

  it('refuses every action on an unknown project', async () => {
    const { service } = setup({ known: [] })
    expect(() => service.getState({ projectId: 'project-1' })).toThrow(PreviewServiceError)
    await expect(service.zoomIn({ projectId: 'project-1' })).rejects.toMatchObject({
      code: 'UNKNOWN_PROJECT'
    })
  })

  it('names the partition of a known project only', () => {
    const { service } = setup({ known: ['project-1'] })
    expect(service.partition({ projectId: 'project-1' })).toBe(previewPartitionFor('project-1'))
    expect(() => service.partition({ projectId: 'project-2' })).toThrow(
      expect.objectContaining({ code: 'UNKNOWN_PROJECT' })
    )
  })

  it('forgets a removed project and detaches its guest', async () => {
    const { service, guest, states, known } = await registered()
    service.removeProject('project-1')
    known.delete('project-1')
    expect(guest.listenerCount('did-navigate')).toBe(0)
    const count = states.length
    guest.destroy()
    expect(states.length).toBe(count)
  })
})

describe('createPreviewService shortcuts', () => {
  it('swallows app shortcuts in the guest and pushes the command to its host', async () => {
    const { service, host, addGuest, shortcuts } = setup()
    const guest = addGuest(7, 'project-1')
    await service.register({ projectId: 'project-1', webContentsId: 7 }, host)
    const input = {
      type: 'keyDown',
      key: 'k',
      code: 'KeyK',
      meta: true,
      control: false,
      shift: false,
      alt: false,
      isAutoRepeat: false
    }
    const event = new FakeEvent()
    guest.emit('before-input-event', event, input)
    expect(event.defaultPrevented).toBe(true)
    expect(shortcuts).toEqual([
      { event: { projectId: 'project-1', command: 'commandPalette.toggle' }, host }
    ])

    const repeat = new FakeEvent()
    guest.emit('before-input-event', repeat, { ...input, isAutoRepeat: true })
    expect(repeat.defaultPrevented).toBe(true)
    expect(shortcuts).toHaveLength(1)

    const typing = new FakeEvent()
    guest.emit('before-input-event', typing, { ...input, meta: false })
    expect(typing.defaultPrevented).toBe(false)
    expect(shortcuts).toHaveLength(1)
  })

  it('forwards the browser commands typed in the guest, so Cmd+R reloads the page', async () => {
    const { guest, shortcuts } = await registered()
    const event = new FakeEvent()
    guest.emit('before-input-event', event, {
      type: 'keyDown',
      key: 'r',
      code: 'KeyR',
      meta: true,
      control: false,
      shift: false,
      alt: false,
      isAutoRepeat: false
    })
    expect(event.defaultPrevented).toBe(true)
    expect(shortcuts.map((entry) => entry.event)).toEqual([
      { projectId: 'project-1', command: 'preview.refresh' }
    ])
  })

  it("keeps the application menu's View chords away from the page, and only those", async () => {
    const { guest } = await registered()
    const key = (key: string, code: string, shift = false): Record<string, unknown> => ({
      type: 'keyDown',
      key,
      code,
      meta: true,
      control: false,
      shift,
      alt: false,
      isAutoRepeat: false
    })

    // Force Reload is not an app shortcut, so only the menu flag keeps it off the app.
    const forceReload = new FakeEvent()
    guest.emit('before-input-event', forceReload, key('R', 'KeyR', true))
    expect(forceReload.defaultPrevented).toBe(false)
    expect(guest.ignoreMenuShortcuts).toBe(true)

    for (const [name, code] of [
      ['q', 'KeyQ'],
      ['c', 'KeyC'],
      ['w', 'KeyW']
    ]) {
      guest.emit('before-input-event', new FakeEvent(), key(name, code))
      expect(guest.ignoreMenuShortcuts).toBe(false)
    }

    guest.emit('before-input-event', new FakeEvent(), key('-', 'Minus'))
    expect(guest.ignoreMenuShortcuts).toBe(true)
  })
})

describe('createPreviewService guest accessor', () => {
  it('answers the registered guest, and null otherwise', async () => {
    const { service, guest, known } = await registered()
    expect(service.guestFor('project-1')).toBe(guest)
    expect(service.guestFor('project-2')).toBeNull()
    expect(service.guestFor('missing')).toBeNull()
    guest.destroyed = true
    expect(service.guestFor('project-1')).toBeNull()
    guest.destroyed = false
    known.delete('project-1')
    expect(service.guestFor('project-1')).toBeNull()
  })

  it('tells listeners when a guest is replaced, destroyed or removed', async () => {
    const { service, host, addGuest, guest } = await registered()
    const changes: string[] = []
    const unsubscribe = service.onGuestChange((projectId) => changes.push(projectId))

    await service.register({ projectId: 'project-1', webContentsId: 7 }, host)
    expect(changes).toEqual([])

    addGuest(8, 'project-1')
    await service.register({ projectId: 'project-1', webContentsId: 8 }, host)
    expect(changes).toEqual(['project-1'])

    guest.destroy()
    expect(changes).toEqual(['project-1'])

    addGuest(9, 'project-2')
    await service.register({ projectId: 'project-2', webContentsId: 9 }, host)
    service.removeProject('project-2')
    expect(changes).toEqual(['project-1', 'project-2', 'project-2'])

    unsubscribe()
    service.removeProject('project-1')
    expect(changes).toHaveLength(3)
  })

  it('lists the open guests with their URL and title, without the debugger', async () => {
    const { service, host, addGuest, guest, known } = await registered()
    guest.url = 'http://localhost:5173/'
    guest.title = 'x'.repeat(MAX_PREVIEW_TITLE_LENGTH + 10)
    const second = addGuest(8, 'project-2')
    second.url = 'http://localhost:3000/'
    second.title = 'Docs'
    await service.register({ projectId: 'project-2', webContentsId: 8 }, host)
    // A project with only zoom state has no guest.
    known.add('project-3')
    await service.zoomIn({ projectId: 'project-3' })

    expect(service.openGuests()).toEqual([
      {
        projectId: 'project-1',
        url: 'http://localhost:5173/',
        title: 'x'.repeat(MAX_PREVIEW_TITLE_LENGTH)
      },
      { projectId: 'project-2', url: 'http://localhost:3000/', title: 'Docs' }
    ])

    second.destroyed = true
    known.delete('project-1')
    expect(service.openGuests()).toEqual([])
  })

  it('tells listeners when the current guest is destroyed', async () => {
    const { service, guest } = await registered()
    const changes: string[] = []
    service.onGuestChange((projectId) => changes.push(projectId))
    guest.destroy()
    expect(changes).toEqual(['project-1'])
  })
})
