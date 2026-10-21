import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'

import { CDP_PAGE_SESSION_ID } from './cdpRelay'
import {
  CdpLeaseError,
  createDebuggerLeases,
  type CdpClientSink,
  type DebuggerLeases
} from './debuggerLease'

class FakeDebugger extends EventEmitter {
  attached = false
  attachError: Error | null = null
  readonly attach = vi.fn((version: string) => {
    void version
    if (this.attachError) throw this.attachError
    this.attached = true
  })
  readonly detach = vi.fn(() => {
    this.attached = false
  })
  readonly sendCommand = vi.fn(
    async (method: string, params?: object, sessionId?: string): Promise<unknown> => {
      void params
      void sessionId
      if (method === 'Target.getTargetInfo') return { targetInfo: { targetId: 'PAGE-1' } }
      return { echoed: method }
    }
  )
  isAttached(): boolean {
    return this.attached
  }
  /** What Electron does when another client or a crash ends the session. */
  externalDetach(reason: string): void {
    this.attached = false
    this.emit('detach', {}, reason)
  }
}

class FakeGuest extends EventEmitter {
  readonly debugger = new FakeDebugger()
  destroyed = false
  devToolsOpened = false
  isDestroyed(): boolean {
    return this.destroyed
  }
  isDevToolsOpened(): boolean {
    return this.devToolsOpened
  }
  getURL(): string {
    return 'http://127.0.0.1:3000/'
  }
  getTitle(): string {
    return 'Home'
  }
  getUserAgent(): string {
    return 'TestAgent/1.0'
  }
  destroy(): void {
    this.destroyed = true
    this.emit('destroyed')
  }
  readonly insertText = vi.fn(async (text: string) => {
    void text
  })
  readonly sendInputEvent = vi.fn()
  readonly selectAll = vi.fn()
  readonly copy = vi.fn()
  readonly cut = vi.fn()
  readonly paste = vi.fn()
  readonly undo = vi.fn()
  readonly redo = vi.fn()
}

interface FakeSink extends CdpClientSink {
  readonly sent: Array<Record<string, unknown>>
  readonly closed: string[]
}

function sink(): FakeSink {
  const sent: Array<Record<string, unknown>> = []
  const closed: string[] = []
  return {
    sent,
    closed,
    send: (message) => sent.push(JSON.parse(message)),
    close: (reason) => closed.push(reason)
  }
}

interface Context {
  readonly leases: DebuggerLeases
  readonly guests: Map<string, FakeGuest>
  readonly ended: string[]
}

function setup(): Context {
  const guests = new Map<string, FakeGuest>([['project-1', new FakeGuest()]])
  const ended: string[] = []
  const leases = createDebuggerLeases({
    guestFor: (projectId) => (guests.get(projectId) ?? null) as unknown as WebContents | null
  })
  leases.onLeaseEnd((projectId) => ended.push(projectId))
  return { leases, guests, ended }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

function codeOf(run: () => unknown): string | undefined {
  try {
    run()
  } catch (cause) {
    if (cause instanceof CdpLeaseError) return cause.code
    throw cause
  }
  return undefined
}

describe('createDebuggerLeases', () => {
  it('attaches the debugger on the first client and detaches after the last', () => {
    const { leases, guests, ended } = setup()
    const dbg = guests.get('project-1')!.debugger
    expect(dbg.attach).not.toHaveBeenCalled()

    const first = leases.connect('project-1', sink())
    const second = leases.connect('project-1', sink())
    expect(dbg.attach).toHaveBeenCalledTimes(1)
    expect(dbg.attach).toHaveBeenCalledWith('1.3')
    expect(leases.clientCount('project-1')).toBe(2)

    first.disconnect()
    expect(dbg.detach).not.toHaveBeenCalled()
    second.disconnect()
    second.disconnect()
    expect(dbg.detach).toHaveBeenCalledTimes(1)
    expect(dbg.listenerCount('message')).toBe(0)
    expect(dbg.listenerCount('detach')).toBe(0)
    expect(guests.get('project-1')!.listenerCount('destroyed')).toBe(0)
    expect(leases.clientCount('project-1')).toBe(0)
    expect(ended).toEqual(['project-1'])
  })

  it('attaches again for a client arriving after the lease ended', () => {
    const { leases, guests } = setup()
    leases.connect('project-1', sink()).disconnect()
    leases.connect('project-1', sink())
    expect(guests.get('project-1')!.debugger.attach).toHaveBeenCalledTimes(2)
  })

  it('refuses a project without a live guest', () => {
    const { leases, guests } = setup()
    expect(codeOf(() => leases.connect('project-2', sink()))).toBe('NOT_REGISTERED')
    guests.get('project-1')!.destroyed = true
    expect(codeOf(() => leases.connect('project-1', sink()))).toBe('NOT_REGISTERED')
  })

  it('refuses while DevTools are open or another debugger is attached', () => {
    const { leases, guests } = setup()
    const guest = guests.get('project-1')!
    guest.devToolsOpened = true
    expect(codeOf(() => leases.connect('project-1', sink()))).toBe('DEVTOOLS_OPEN')
    guest.devToolsOpened = false
    guest.debugger.attached = true
    expect(codeOf(() => leases.connect('project-1', sink()))).toBe('ATTACH_FAILED')
    expect(guest.debugger.attach).not.toHaveBeenCalled()
  })

  it('refuses cleanly when the attach throws', () => {
    const { leases, guests, ended } = setup()
    const dbg = guests.get('project-1')!.debugger
    dbg.attachError = new Error('Another debugger is already attached to this target')
    expect(codeOf(() => leases.connect('project-1', sink()))).toBe('ATTACH_FAILED')
    expect(dbg.listenerCount('message')).toBe(0)
    expect(leases.clientCount('project-1')).toBe(0)
    expect(ended).toEqual([])
    dbg.attachError = null
    leases.connect('project-1', sink())
    expect(leases.clientCount('project-1')).toBe(1)
  })

  it('relays page commands to the debugger and its events to every client', async () => {
    const { leases, guests } = setup()
    const dbg = guests.get('project-1')!.debugger
    const a = sink()
    const b = sink()
    const clientA = leases.connect('project-1', a)
    const clientB = leases.connect('project-1', b)
    clientA.receive(JSON.stringify({ id: 1, method: 'Target.setAutoAttach', params: {} }))
    clientB.receive(JSON.stringify({ id: 1, method: 'Target.setAutoAttach', params: {} }))
    clientA.receive(
      JSON.stringify({ id: 2, method: 'Page.reload', params: {}, sessionId: CDP_PAGE_SESSION_ID })
    )
    await settle()
    expect(dbg.sendCommand).toHaveBeenCalledWith('Page.reload', {})
    expect(a.sent).toContainEqual({
      id: 2,
      result: { echoed: 'Page.reload' },
      sessionId: CDP_PAGE_SESSION_ID
    })
    expect(b.sent.some((message) => message['id'] === 2)).toBe(false)

    a.sent.length = 0
    b.sent.length = 0
    dbg.emit('message', {}, 'Page.loadEventFired', { timestamp: 1 }, '')
    const event = {
      method: 'Page.loadEventFired',
      params: { timestamp: 1 },
      sessionId: CDP_PAGE_SESSION_ID
    }
    expect(a.sent).toEqual([event])
    expect(b.sent).toEqual([event])
  })

  it('delivers page keyboard input through the guest, not the debugger', async () => {
    const { leases, guests } = setup()
    const guest = guests.get('project-1')!
    const a = sink()
    const client = leases.connect('project-1', a)
    client.receive(
      JSON.stringify({
        id: 4,
        method: 'Input.insertText',
        params: { text: 'Ada' },
        sessionId: CDP_PAGE_SESSION_ID
      })
    )
    client.receive(
      JSON.stringify({
        id: 5,
        method: 'Input.dispatchKeyEvent',
        params: { type: 'keyDown', key: 'Enter', text: '\r' },
        sessionId: CDP_PAGE_SESSION_ID
      })
    )
    client.receive(
      JSON.stringify({
        id: 6,
        method: 'Input.dispatchKeyEvent',
        params: { type: 'keyDown', key: 'Hyper' },
        sessionId: CDP_PAGE_SESSION_ID
      })
    )
    await settle()
    expect(guest.insertText).toHaveBeenCalledWith('Ada')
    expect(guest.sendInputEvent.mock.calls).toEqual([
      [{ type: 'rawKeyDown', keyCode: 'Enter', modifiers: [] }],
      [{ type: 'char', keyCode: '\r', modifiers: [] }]
    ])
    expect(guest.debugger.sendCommand).not.toHaveBeenCalledWith(
      expect.stringMatching(/^Input\./),
      expect.anything()
    )
    expect(a.sent).toContainEqual({ id: 4, result: {}, sessionId: CDP_PAGE_SESSION_ID })
    expect(a.sent).toContainEqual({ id: 5, result: {}, sessionId: CDP_PAGE_SESSION_ID })
    expect(a.sent.find((message) => message['id'] === 6)).toHaveProperty('error')
  })

  it('answers keyboard input only after a round trip through the guest', async () => {
    const { leases, guests } = setup()
    const guest = guests.get('project-1')!
    const order: string[] = []
    let release: () => void = () => undefined
    guest.sendInputEvent.mockImplementation(() => order.push('sendInputEvent'))
    guest.debugger.sendCommand.mockImplementation(async (method: string) => {
      order.push(method)
      if (method === 'Runtime.evaluate') {
        await new Promise<void>((resolve) => {
          release = resolve
        })
      }
      return {}
    })
    const a = sink()
    const client = leases.connect('project-1', a)
    client.receive(
      JSON.stringify({
        id: 7,
        method: 'Input.dispatchKeyEvent',
        params: { type: 'keyUp', key: 'a' },
        sessionId: CDP_PAGE_SESSION_ID
      })
    )
    await settle()
    expect(order).toEqual(['sendInputEvent', 'Runtime.evaluate'])
    expect(guest.debugger.sendCommand).toHaveBeenCalledWith(
      'Runtime.evaluate',
      expect.objectContaining({ awaitPromise: true })
    )
    expect(a.sent.find((message) => message['id'] === 7)).toBeUndefined()
    release()
    await settle()
    expect(a.sent).toContainEqual({ id: 7, result: {}, sessionId: CDP_PAGE_SESSION_ID })
  })

  it('forwards child-session commands with their session id', async () => {
    const { leases, guests } = setup()
    const client = leases.connect('project-1', sink())
    client.receive(JSON.stringify({ id: 3, method: 'DOM.enable', sessionId: 'IFRAME' }))
    await settle()
    expect(guests.get('project-1')!.debugger.sendCommand).toHaveBeenCalledWith(
      'DOM.enable',
      {},
      'IFRAME'
    )
  })

  it('closes every client when the debugger is detached elsewhere', () => {
    const { leases, guests, ended } = setup()
    const dbg = guests.get('project-1')!.debugger
    const a = sink()
    const b = sink()
    const client = leases.connect('project-1', a)
    leases.connect('project-1', b)
    dbg.externalDetach('target closed')
    expect(a.closed).toEqual(['The debugger was detached (target closed).'])
    expect(b.closed).toEqual(['The debugger was detached (target closed).'])
    expect(dbg.detach).not.toHaveBeenCalled()
    expect(ended).toEqual(['project-1'])
    client.disconnect()
    expect(ended).toEqual(['project-1'])
  })

  it('closes every client when the guest is destroyed', () => {
    const { leases, guests } = setup()
    const a = sink()
    leases.connect('project-1', a)
    guests.get('project-1')!.destroy()
    expect(a.closed).toEqual(['The page was closed.'])
    expect(leases.clientCount('project-1')).toBe(0)
  })

  it('ends the lease when DevTools open on the page', () => {
    const { leases, guests } = setup()
    const guest = guests.get('project-1')!
    const a = sink()
    leases.connect('project-1', a)
    guest.emit('devtools-opened')
    expect(a.closed).toEqual(['DevTools were opened for this page.'])
    expect(guest.debugger.detach).toHaveBeenCalledTimes(1)
  })

  it('ends the lease when the project gets another guest', () => {
    const { leases, guests } = setup()
    const old = guests.get('project-1')!
    const a = sink()
    leases.connect('project-1', a)
    leases.guestChanged('project-1')
    expect(a.closed).toEqual([])

    guests.set('project-1', new FakeGuest())
    leases.guestChanged('project-1')
    expect(a.closed).toEqual(['The page was replaced.'])
    expect(old.debugger.detach).toHaveBeenCalledTimes(1)
  })

  it('drops a closed client relay replies that arrive late', async () => {
    const { leases, guests } = setup()
    let resolve: (value: unknown) => void = () => undefined
    guests
      .get('project-1')!
      .debugger.sendCommand.mockImplementationOnce(() => new Promise((done) => (resolve = done)))
    const a = sink()
    const client = leases.connect('project-1', a)
    client.receive(JSON.stringify({ id: 4, method: 'Page.reload', sessionId: CDP_PAGE_SESSION_ID }))
    client.disconnect()
    resolve({})
    await settle()
    expect(a.sent).toEqual([])
  })

  it('reports whether a project can be leased without attaching', () => {
    const { leases, guests } = setup()
    const guest = guests.get('project-1')!
    expect(() => leases.check('project-1')).not.toThrow()
    guest.devToolsOpened = true
    expect(codeOf(() => leases.check('project-1'))).toBe('DEVTOOLS_OPEN')
    expect(codeOf(() => leases.check('project-2'))).toBe('NOT_REGISTERED')
    expect(guest.debugger.attach).not.toHaveBeenCalled()
  })

  it('ends every lease on dispose', () => {
    const { leases, guests } = setup()
    const a = sink()
    leases.connect('project-1', a)
    leases.dispose()
    expect(a.closed).toEqual(['The app is quitting.'])
    expect(guests.get('project-1')!.debugger.detach).toHaveBeenCalledTimes(1)
  })
})
