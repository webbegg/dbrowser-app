import { describe, expect, it } from 'vitest'

import {
  PICKER_MESSAGE_SOURCE,
  PICKER_STOP_SOURCE,
  type GuestPickMessage,
  type PickedElementPayload
} from '@shared/contracts/pick'
import { createGuestPickController, type GuestPickHost } from './guestPickController'

const FIRST = 'a'.repeat(32)
const SECOND = 'b'.repeat(32)

const ELEMENT: PickedElementPayload = {
  selector: '#save',
  tag: 'button',
  role: 'button',
  name: 'Save',
  text: 'Save',
  box: { x: 0, y: 0, width: 10, height: 10 },
  components: [],
  source: null
}

interface FakeHost extends GuestPickHost {
  readonly sent: GuestPickMessage[]
  readonly scripts: string[]
  readonly posted: unknown[]
  readonly listeners: Set<(event: MessageEvent) => void>
  /** Dispatches a page message to the current listeners (`fromPage`: posted by the page window). */
  fromPicker(data: unknown, fromPage?: boolean): void
  failNextScript(): void
}

const PAGE = {}

function fakeHost(): FakeHost {
  let nonces = 0
  let failNext = false
  const listeners = new Set<(event: MessageEvent) => void>()
  const host: FakeHost = {
    sent: [],
    scripts: [],
    posted: [],
    listeners,
    send: (message) => host.sent.push(message),
    runInPage: (script) => {
      host.scripts.push(script)
      if (failNext) {
        failNext = false
        return Promise.reject(new Error('Script failed to execute.'))
      }
      return Promise.resolve()
    },
    addMessageListener: (listener) => listeners.add(listener),
    removeMessageListener: (listener) => listeners.delete(listener),
    postToPage: (message) => host.posted.push(message),
    isFromPage: (event) => event.source === PAGE,
    randomNonce: () => `nonce-${++nonces}`,
    fromPicker: (data, fromPage = true) => {
      const event = { data, source: fromPage ? PAGE : null } as unknown as MessageEvent
      for (const listener of [...listeners]) listener(event)
    },
    failNextScript: () => {
      failNext = true
    }
  }
  return host
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
const picker = (nonce: string, message: Record<string, unknown>): Record<string, unknown> => ({
  source: PICKER_MESSAGE_SOURCE,
  nonce,
  ...message
})

describe('createGuestPickController', () => {
  it('injects the picker with a fresh nonce and passes ready through', () => {
    const host = fakeHost()
    createGuestPickController(host).start(FIRST)
    expect(host.scripts).toHaveLength(1)
    expect(host.scripts[0]).toContain(JSON.stringify('nonce-1'))
    host.fromPicker(picker('nonce-1', { kind: 'ready' }))
    expect(host.sent).toEqual([{ activationId: FIRST, kind: 'ready' }])
    expect(host.listeners.size).toBe(1)
  })

  it('finishes on a pick or a cancel from the picker, without asking it to stop', () => {
    const host = fakeHost()
    const controller = createGuestPickController(host)
    controller.start(FIRST)
    host.fromPicker(picker('nonce-1', { kind: 'picked', element: ELEMENT }))
    expect(host.sent).toEqual([{ activationId: FIRST, kind: 'picked', element: ELEMENT }])
    expect(host.listeners.size).toBe(0)
    expect(host.posted).toEqual([])
    // Nothing more counts for a finished activation.
    host.fromPicker(picker('nonce-1', { kind: 'cancelled' }))
    expect(host.sent).toHaveLength(1)

    controller.start(SECOND)
    host.fromPicker(picker('nonce-2', { kind: 'cancelled' }))
    expect(host.sent.at(-1)).toEqual({ activationId: SECOND, kind: 'cancelled' })
    expect(host.listeners.size).toBe(0)
  })

  it('replaces an active activation, stopping its picker', () => {
    const host = fakeHost()
    const controller = createGuestPickController(host)
    controller.start(FIRST)
    controller.start(SECOND)
    expect(host.posted).toEqual([{ source: PICKER_STOP_SOURCE, nonce: 'nonce-1' }])
    expect(host.listeners.size).toBe(1)
    host.fromPicker(picker('nonce-1', { kind: 'picked', element: ELEMENT }))
    expect(host.sent).toEqual([])
    host.fromPicker(picker('nonce-2', { kind: 'ready' }))
    expect(host.sent).toEqual([{ activationId: SECOND, kind: 'ready' }])
  })

  it('ignores stale nonces, other sources, forged kinds and malformed payloads', () => {
    const host = fakeHost()
    createGuestPickController(host).start(FIRST)
    host.fromPicker(picker('nonce-0', { kind: 'ready' }))
    host.fromPicker(picker('nonce-1', { kind: 'ready' }), false)
    host.fromPicker({ source: 'someone-else', nonce: 'nonce-1', kind: 'ready' })
    host.fromPicker(picker('nonce-1', { kind: 'failed' }))
    host.fromPicker(picker('nonce-1', { kind: 'picked', element: { ...ELEMENT, tag: '' } }))
    host.fromPicker(null)
    expect(host.sent).toEqual([])
    expect(host.listeners.size).toBe(1)
  })

  it('cancels from main by stopping the picker and sending nothing', () => {
    const host = fakeHost()
    const controller = createGuestPickController(host)
    controller.cancel()
    expect(host.posted).toEqual([])
    controller.start(FIRST)
    controller.cancel()
    expect(host.posted).toEqual([{ source: PICKER_STOP_SOURCE, nonce: 'nonce-1' }])
    expect(host.listeners.size).toBe(0)
    expect(host.sent).toEqual([])
  })

  it('reports failed when the picker script cannot run', async () => {
    const host = fakeHost()
    const controller = createGuestPickController(host)
    host.failNextScript()
    controller.start(FIRST)
    await flush()
    expect(host.sent).toEqual([{ activationId: FIRST, kind: 'failed' }])
    expect(host.listeners.size).toBe(0)
  })

  it('stays quiet when a replaced activation fails late', async () => {
    const host = fakeHost()
    const controller = createGuestPickController(host)
    host.failNextScript()
    controller.start(FIRST)
    controller.start(SECOND)
    await flush()
    expect(host.sent).toEqual([])
    expect(host.listeners.size).toBe(1)
  })
})
