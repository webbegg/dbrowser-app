import { describe, expect, it, vi } from 'vitest'

import { CDP_PAGE_SESSION_ID, createCdpRelayConnection, type CdpRelayTarget } from './cdpRelay'

const TARGET_ID = 'TARGET-1'

interface Harness {
  readonly target: CdpRelayTarget & { readonly send: ReturnType<typeof vi.fn> }
  readonly written: Array<Record<string, unknown>>
  readonly receive: (message: Record<string, unknown>) => void
  readonly event: (method: string, params: unknown, sessionId?: string) => void
}

function setup(send = vi.fn(async (): Promise<unknown> => ({ ok: true }))): Harness {
  const written: Array<Record<string, unknown>> = []
  const target = {
    send,
    targetId: async () => TARGET_ID,
    url: () => 'http://127.0.0.1:3000/',
    title: () => 'Home',
    userAgent: () => 'TestAgent/1.0'
  }
  const relay = createCdpRelayConnection(target, (message) => written.push(JSON.parse(message)))
  return {
    target,
    written,
    receive: (message) => relay.receive(JSON.stringify(message)),
    event: (method, params, sessionId) => relay.event(method, params, sessionId)
  }
}

/** The session id in the reply to command `id`. */
function sessionOf(written: Array<Record<string, unknown>>, id: number): string {
  const reply = written.find((message) => message['id'] === id)
  return (reply?.['result'] as { sessionId: string }).sessionId
}

/** Lets the relay's pending command promises settle. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('createCdpRelayConnection', () => {
  it('answers Browser.getVersion itself', async () => {
    const { receive, written, target } = setup()
    receive({ id: 1, method: 'Browser.getVersion' })
    await settle()
    expect(written).toEqual([
      {
        id: 1,
        result: {
          protocolVersion: '1.3',
          product: 'Electron',
          revision: '',
          userAgent: 'TestAgent/1.0',
          jsVersion: ''
        }
      }
    ])
    expect(target.send).not.toHaveBeenCalled()
  })

  it('lists only the page in Target.getTargets', async () => {
    const { receive, written } = setup()
    receive({ id: 2, method: 'Target.getTargets' })
    await settle()
    expect(written).toEqual([
      {
        id: 2,
        result: {
          targetInfos: [
            expect.objectContaining({
              targetId: TARGET_ID,
              type: 'page',
              title: 'Home',
              url: 'http://127.0.0.1:3000/',
              attached: true
            })
          ]
        }
      }
    ])
  })

  it('announces the page once, right after the first Target.setAutoAttach reply', async () => {
    const { receive, written } = setup()
    receive({ id: 3, method: 'Target.setAutoAttach', params: { autoAttach: true } })
    await settle()
    receive({ id: 4, method: 'Target.setAutoAttach', params: { autoAttach: true } })
    await settle()
    expect(written).toEqual([
      { id: 3, result: {} },
      {
        method: 'Target.attachedToTarget',
        params: {
          sessionId: CDP_PAGE_SESSION_ID,
          targetInfo: expect.objectContaining({ targetId: TARGET_ID, type: 'page' }),
          waitingForDebugger: false
        }
      },
      { id: 4, result: {} }
    ])
  })

  it('attaches only to its own target', async () => {
    const { receive, written } = setup()
    receive({ id: 5, method: 'Target.attachToTarget', params: { targetId: TARGET_ID } })
    receive({ id: 6, method: 'Target.attachToTarget', params: { targetId: 'OTHER' } })
    await settle()
    expect(written[0]).toEqual({ id: 5, result: { sessionId: expect.any(String) } })
    expect(written[1]).toEqual({
      id: 6,
      error: { code: -32000, message: expect.stringContaining('Only this') }
    })
  })

  it('acknowledges discovery and permission commands', async () => {
    const { receive, written, target } = setup()
    receive({ id: 7, method: 'Target.setDiscoverTargets', params: { discover: true } })
    receive({ id: 8, method: 'Browser.grantPermissions', params: {} })
    receive({ id: 81, method: 'Browser.setDownloadBehavior', params: { behavior: 'deny' } })
    await settle()
    expect(written).toEqual([
      { id: 7, result: {} },
      { id: 8, result: {} },
      { id: 81, result: {} }
    ])
    expect(target.send).not.toHaveBeenCalled()
  })

  it('refuses unknown browser-level commands', async () => {
    const { receive, written } = setup()
    receive({ id: 9, method: 'Browser.close' })
    await settle()
    expect(written).toEqual([
      {
        id: 9,
        error: { code: -32000, message: 'Not supported for an embedded browser: Browser.close' }
      }
    ])
  })

  it('forwards page commands to the debugger and replies on the same session', async () => {
    const send = vi.fn(async () => ({ result: { value: 2 } }))
    const { receive, written, target } = setup(send)
    receive({
      id: 10,
      method: 'Runtime.evaluate',
      params: { expression: '1+1' },
      sessionId: CDP_PAGE_SESSION_ID
    })
    await settle()
    expect(target.send).toHaveBeenCalledWith('Runtime.evaluate', { expression: '1+1' }, undefined)
    expect(written).toEqual([
      { id: 10, result: { result: { value: 2 } }, sessionId: CDP_PAGE_SESSION_ID }
    ])
  })

  it('routes extra page sessions to the page and child sessions to their own id', async () => {
    const { receive, written, target } = setup()
    receive({ id: 11, method: 'Target.attachToTarget', params: { targetId: TARGET_ID } })
    await settle()
    const extra = sessionOf(written, 11)
    receive({ id: 12, method: 'DOM.enable', sessionId: extra })
    receive({ id: 13, method: 'DOM.enable', sessionId: 'IFRAME-SESSION' })
    await settle()
    expect(target.send).toHaveBeenNthCalledWith(1, 'DOM.enable', {}, undefined)
    expect(target.send).toHaveBeenNthCalledWith(2, 'DOM.enable', {}, 'IFRAME-SESSION')
  })

  it('answers Runtime.runIfWaitingForDebugger on the page without the debugger', async () => {
    const { receive, written, target } = setup()
    receive({ id: 14, method: 'Runtime.runIfWaitingForDebugger', sessionId: CDP_PAGE_SESSION_ID })
    receive({ id: 15, method: 'Runtime.runIfWaitingForDebugger', sessionId: 'WORKER' })
    await settle()
    expect(target.send).toHaveBeenCalledTimes(1)
    expect(target.send).toHaveBeenCalledWith('Runtime.runIfWaitingForDebugger', {}, 'WORKER')
    expect(written[0]).toEqual({ id: 14, result: {}, sessionId: CDP_PAGE_SESSION_ID })
  })

  it('replies with the debugger error when a page command fails', async () => {
    const send = vi.fn(async () => {
      throw new Error('No node with given id')
    })
    const { receive, written } = setup(send)
    receive({ id: 16, method: 'DOM.focus', sessionId: CDP_PAGE_SESSION_ID })
    await settle()
    expect(written).toEqual([
      {
        id: 16,
        error: { code: -32000, message: 'No node with given id' },
        sessionId: CDP_PAGE_SESSION_ID
      }
    ])
  })

  it('ignores malformed messages', async () => {
    const { receive, written } = setup()
    receive({ method: 'Browser.getVersion' })
    receive({ id: 'one', method: 'Browser.getVersion' })
    await settle()
    expect(written).toEqual([])
  })

  it('forwards page events only after auto-attach, to every page session', async () => {
    const { receive, written, event } = setup()
    event('Page.loadEventFired', { timestamp: 1 }, '')
    expect(written).toEqual([])
    receive({ id: 17, method: 'Target.setAutoAttach', params: { autoAttach: true } })
    receive({ id: 18, method: 'Target.attachToTarget', params: { targetId: TARGET_ID } })
    await settle()
    const extra = sessionOf(written, 18)
    written.length = 0
    event('Page.loadEventFired', { timestamp: 2 }, '')
    event('Runtime.consoleAPICalled', { type: 'log' }, 'IFRAME-SESSION')
    event('Browser.downloadWillBegin', { guid: 'g' }, '')
    expect(written).toEqual([
      { method: 'Page.loadEventFired', params: { timestamp: 2 }, sessionId: CDP_PAGE_SESSION_ID },
      { method: 'Page.loadEventFired', params: { timestamp: 2 }, sessionId: extra },
      { method: 'Runtime.consoleAPICalled', params: { type: 'log' }, sessionId: 'IFRAME-SESSION' },
      { method: 'Browser.downloadWillBegin', params: { guid: 'g' } }
    ])
  })

  it('stops sending events to a detached extra session', async () => {
    const { receive, written, event } = setup()
    receive({ id: 19, method: 'Target.setAutoAttach', params: { autoAttach: true } })
    receive({ id: 20, method: 'Target.attachToTarget', params: { targetId: TARGET_ID } })
    await settle()
    const extra = sessionOf(written, 20)
    receive({ id: 21, method: 'Target.detachFromTarget', params: { sessionId: extra } })
    await settle()
    written.length = 0
    event('Page.frameNavigated', {}, undefined)
    expect(written).toEqual([
      { method: 'Page.frameNavigated', params: {}, sessionId: CDP_PAGE_SESSION_ID }
    ])
  })
})
