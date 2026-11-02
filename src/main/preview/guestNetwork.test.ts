import type { WebContents } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  MAX_PREVIEW_NETWORK_HEADERS,
  MAX_PREVIEW_NETWORK_HEADER_LENGTH,
  MAX_PREVIEW_NETWORK_URL_LENGTH,
  decodePreviewNetworkEntry,
  type PreviewNetworkBatch
} from '@shared/contracts/previewNetwork'

import { createGuestNetwork, type NetworkSession } from './guestNetwork'

type Listener = ((details: Record<string, unknown>, callback?: (r: unknown) => void) => void) | null

/** A session's `webRequest` that keeps one listener per event, like Electron's. */
class FakeWebRequest {
  readonly listeners = new Map<string, Listener>()
  readonly callbacks: unknown[] = []

  onBeforeRequest(listener: Listener): void {
    this.listeners.set('beforeRequest', listener)
  }
  onSendHeaders(listener: Listener): void {
    this.listeners.set('sendHeaders', listener)
  }
  onResponseStarted(listener: Listener): void {
    this.listeners.set('responseStarted', listener)
  }
  onBeforeRedirect(listener: Listener): void {
    this.listeners.set('beforeRedirect', listener)
  }
  onCompleted(listener: Listener): void {
    this.listeners.set('completed', listener)
  }
  onErrorOccurred(listener: Listener): void {
    this.listeners.set('errorOccurred', listener)
  }

  /** The events that still have a listener. */
  registered(): string[] {
    return [...this.listeners].filter(([, listener]) => listener !== null).map(([event]) => event)
  }

  emit(event: string, details: Record<string, unknown>): void {
    this.listeners.get(event)?.(details, (response) => this.callbacks.push(response))
  }

  /** A request's whole life, as Electron reports it. */
  start(id: number, url: string, extra: Record<string, unknown> = {}): void {
    const base = { id, url, method: 'GET', resourceType: 'xhr', webContentsId: 7, ...extra }
    this.emit('beforeRequest', { ...base, timestamp: 1_000, referrer: '', uploadData: [] })
    this.emit('sendHeaders', {
      ...base,
      timestamp: 1_001,
      requestHeaders: { Accept: 'application/json', ...(extra.requestHeaders as object) }
    })
  }

  complete(id: number, statusCode = 200, extra: Record<string, unknown> = {}): void {
    const details = {
      id,
      timestamp: 1_250,
      fromCache: false,
      statusCode,
      statusLine: `HTTP/1.1 ${statusCode}`,
      responseHeaders: { 'Content-Type': ['application/json'] },
      error: '',
      ...extra
    }
    this.emit('responseStarted', { ...details, timestamp: 1_200 })
    this.emit('completed', details)
  }

  /** A server redirect: Electron reports it, then starts the same request id again. */
  redirect(id: number, from: string, to: string, statusCode = 302): void {
    this.emit('beforeRedirect', {
      id,
      url: from,
      method: 'GET',
      resourceType: 'xhr',
      timestamp: 1_160,
      redirectURL: to,
      statusCode,
      statusLine: `HTTP/1.1 ${statusCode} Found`,
      fromCache: false,
      responseHeaders: { Location: [to] }
    })
    this.start(id, to)
  }

  fail(id: number, error: string): void {
    this.emit('errorOccurred', { id, timestamp: 1_100, fromCache: false, error })
  }
}

class FakeGuest {
  destroyed = false
  isDestroyed(): boolean {
    return this.destroyed
  }
}

function setup(options: { capacity?: number; emit?: (batch: PreviewNetworkBatch) => void } = {}): {
  network: ReturnType<typeof createGuestNetwork>
  guests: Map<string, FakeGuest>
  sessions: Map<string, { webRequest: FakeWebRequest }>
  open: (projectId: string) => FakeWebRequest
} {
  const guests = new Map<string, FakeGuest>()
  const sessions = new Map<string, { webRequest: FakeWebRequest }>()
  const network = createGuestNetwork({
    guestFor: (projectId) => (guests.get(projectId) ?? null) as unknown as WebContents | null,
    sessionFor: (projectId) => {
      let session = sessions.get(projectId)
      if (!session) {
        session = { webRequest: new FakeWebRequest() }
        sessions.set(projectId, session)
      }
      return session as unknown as NetworkSession
    },
    capacity: options.capacity,
    emit: options.emit,
    pushIntervalMs: 100
  })
  const open = (projectId: string): FakeWebRequest => {
    guests.set(projectId, new FakeGuest())
    network.guestChanged(projectId)
    return sessions.get(projectId)!.webRequest
  }
  return { network, guests, sessions, open }
}

describe('createGuestNetwork', () => {
  it('records a request as pending, then completes the same entry in place', () => {
    const { network, open } = setup()
    const requests = open('project-1')
    requests.start(41, 'http://localhost:5173/api/todos')

    expect(network.read('project-1', {}).entries).toEqual([
      {
        seq: 1,
        requestId: 41,
        method: 'GET',
        url: 'http://localhost:5173/api/todos',
        resourceType: 'xhr',
        startTime: 1_000,
        endTime: null,
        pending: true,
        statusCode: null,
        statusLine: '',
        fromCache: false,
        error: null,
        requestHeaders: [{ name: 'Accept', value: 'application/json' }],
        responseHeaders: []
      }
    ])

    requests.complete(41, 200, { fromCache: true })
    const read = network.read('project-1', {})
    expect(read.entries).toEqual([
      {
        seq: 1,
        requestId: 41,
        method: 'GET',
        url: 'http://localhost:5173/api/todos',
        resourceType: 'xhr',
        startTime: 1_000,
        endTime: 1_250,
        pending: false,
        statusCode: 200,
        statusLine: 'HTTP/1.1 200',
        fromCache: true,
        error: null,
        requestHeaders: [{ name: 'Accept', value: 'application/json' }],
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }]
      }
    ])
    expect(read).toMatchObject({ cursor: 1, more: false, dropped: 0 })
  })

  it('completes a redirected request with its 3xx status and records the target as its own entry', () => {
    const { network, open } = setup()
    const requests = open('project-1')
    requests.start(7, 'http://localhost:5173/old')
    requests.redirect(7, 'http://localhost:5173/old', 'http://localhost:5173/new', 301)
    requests.complete(7, 200)

    const read = network.read('project-1', {})
    expect(
      read.entries.map((entry) => [
        entry.seq,
        entry.url,
        entry.pending,
        entry.statusCode,
        entry.endTime
      ])
    ).toEqual([
      [1, 'http://localhost:5173/old', false, 301, 1_160],
      [2, 'http://localhost:5173/new', false, 200, 1_250]
    ])
    expect(read.entries[0]?.responseHeaders).toEqual([
      { name: 'Location', value: 'http://localhost:5173/new' }
    ])
    expect(network.read('project-1', { failedOnly: true }).entries).toEqual([])
  })

  it('lets every request through untouched', () => {
    const { open } = setup()
    const requests = open('project-1')
    requests.start(1, 'http://localhost:5173/')
    expect(requests.callbacks).toEqual([{}])
  })

  it('counts a status of 400 or above and a network error as failed', () => {
    const { network, open } = setup()
    const requests = open('project-1')
    requests.start(1, 'http://localhost:5173/ok')
    requests.complete(1, 200)
    requests.start(2, 'http://localhost:5173/missing')
    requests.complete(2, 404)
    requests.start(3, 'http://localhost:4000/api')
    requests.fail(3, 'net::ERR_CONNECTION_REFUSED')
    requests.start(4, 'http://localhost:5173/slow')

    const failed = network.read('project-1', { failedOnly: true })
    expect(failed.entries.map((entry) => entry.url)).toEqual([
      'http://localhost:5173/missing',
      'http://localhost:4000/api'
    ])
    expect(failed.entries[1]).toMatchObject({
      pending: false,
      statusCode: null,
      endTime: 1_100,
      error: 'net::ERR_CONNECTION_REFUSED'
    })
    expect(failed.cursor).toBe(4)
    expect(network.read('project-1', {}).entries).toHaveLength(4)
  })

  it('filters by resource type', () => {
    const { network, open } = setup()
    const requests = open('project-1')
    requests.start(1, 'http://localhost:5173/', { resourceType: 'mainFrame' })
    requests.start(2, 'http://localhost:5173/main.js', { resourceType: 'script' })
    requests.start(3, 'http://localhost:5173/api', { resourceType: 'xhr' })
    requests.start(4, 'http://localhost:5173/chunk.js', { resourceType: 'script' })

    const scripts = network.read('project-1', { resourceType: 'script' })
    expect(scripts.entries.map((entry) => entry.seq)).toEqual([2, 4])
    expect(network.read('project-1', { resourceType: 'image' }).entries).toEqual([])
  })

  it('masks credential header values before they leave the module', () => {
    const { network, open } = setup()
    const requests = open('project-1')
    requests.start(1, 'http://localhost:5173/api', {
      requestHeaders: {
        authorization: 'Bearer secret-token',
        'Proxy-Authorization': 'Basic abc',
        Cookie: 'session=abc'
      }
    })
    requests.complete(1, 200, {
      responseHeaders: { 'Set-Cookie': ['a=1', 'b=2'], 'Content-Type': ['text/html'] }
    })

    const [entry] = network.read('project-1', {}).entries
    expect(entry?.requestHeaders).toEqual([
      { name: 'Accept', value: 'application/json' },
      { name: 'authorization', value: '••••••' },
      { name: 'Proxy-Authorization', value: '••••••' },
      { name: 'Cookie', value: '••••••' }
    ])
    expect(entry?.responseHeaders).toEqual([
      { name: 'Set-Cookie', value: '••••••' },
      { name: 'Set-Cookie', value: '••••••' },
      { name: 'Content-Type', value: 'text/html' }
    ])
    expect(JSON.stringify(entry)).not.toMatch(/secret-token|abc|a=1/)
  })

  it('masks API key, auth, CSRF and AWS session token headers whatever their case', () => {
    const { network, open } = setup()
    const requests = open('project-1')
    requests.start(1, 'http://localhost:5173/api', {
      requestHeaders: {
        'X-API-Key': 'key-1',
        'x-auth-token': 'auth-2',
        'X-CSRF-Token': 'csrf-3',
        'X-XSRF-TOKEN': 'xsrf-4',
        'X-Amz-Security-Token': 'amz-5'
      }
    })

    const [entry] = network.read('project-1', {}).entries
    expect(entry?.requestHeaders).toEqual([
      { name: 'Accept', value: 'application/json' },
      { name: 'X-API-Key', value: '••••••' },
      { name: 'x-auth-token', value: '••••••' },
      { name: 'X-CSRF-Token', value: '••••••' },
      { name: 'X-XSRF-TOKEN', value: '••••••' },
      { name: 'X-Amz-Security-Token', value: '••••••' }
    ])
    expect(JSON.stringify(entry)).not.toMatch(/key-1|auth-2|csrf-3|xsrf-4|amz-5/)
  })

  it('keeps requests without a webContents id (service workers) for the partition’s project', () => {
    const { network, open } = setup()
    const first = open('project-1')
    const second = open('project-2')
    second.start(1, 'http://localhost:3000/sw-fetch', { webContentsId: undefined })
    first.start(1, 'http://localhost:5173/page')

    expect(network.read('project-2', {}).entries.map((entry) => entry.url)).toEqual([
      'http://localhost:3000/sw-fetch'
    ])
    expect(network.read('project-1', {}).entries.map((entry) => entry.url)).toEqual([
      'http://localhost:5173/page'
    ])
  })

  it('keeps the newest entries up to its capacity and reports the dropped ones', () => {
    const { network, open } = setup({ capacity: 2 })
    const requests = open('project-1')
    for (const id of [1, 2, 3, 4]) requests.start(id, `http://localhost:5173/${id}`)
    requests.complete(1, 500)

    const read = network.read('project-1', {})
    expect(read.entries.map((entry) => entry.seq)).toEqual([3, 4])
    expect(read.entries.every((entry) => entry.pending)).toBe(true)
    expect(read.dropped).toBe(2)
    expect(network.read('project-1', { since: 1 }).dropped).toBe(1)
    expect(network.read('project-1', { since: 2 }).dropped).toBe(0)
    expect(read.cursor).toBe(4)
  })

  it('cuts long strings and header lists so every entry fits the contract', () => {
    const { network, open } = setup()
    const requests = open('project-1')
    const longUrl = `http://localhost:5173/?q=${'x'.repeat(MAX_PREVIEW_NETWORK_URL_LENGTH)}`
    const manyHeaders = Object.fromEntries(
      Array.from({ length: MAX_PREVIEW_NETWORK_HEADERS + 10 }, (_, i) => [`X-${i}`, 'v'])
    )
    requests.start(1, longUrl, {
      requestHeaders: {
        'X-Long': 'y'.repeat(MAX_PREVIEW_NETWORK_HEADER_LENGTH + 1),
        ...manyHeaders
      }
    })
    requests.fail(1, `net::ERR_FAILED ${'z'.repeat(10_000)}`)

    const [entry] = network.read('project-1', {}).entries
    expect(entry?.url.length).toBe(MAX_PREVIEW_NETWORK_URL_LENGTH)
    expect(entry?.url.startsWith('http://localhost:5173/?q=xxx')).toBe(true)
    expect(entry?.requestHeaders).toHaveLength(MAX_PREVIEW_NETWORK_HEADERS)
    expect(entry?.requestHeaders[1]?.value.length).toBe(MAX_PREVIEW_NETWORK_HEADER_LENGTH)
    expect(decodePreviewNetworkEntry(entry)).toEqual(entry)
  })

  it('keeps the log across navigations of the same guest', () => {
    const { network, open } = setup()
    const requests = open('project-1')
    requests.start(1, 'http://localhost:5173/', { resourceType: 'mainFrame' })
    network.guestChanged('project-1')
    requests.start(2, 'http://localhost:5173/next', { resourceType: 'mainFrame' })
    expect(network.read('project-1', {}).entries.map((entry) => entry.seq)).toEqual([1, 2])
  })

  it('starts an empty log for a replaced guest and stops listening when the guest goes away', () => {
    const { network, guests, open } = setup()
    const requests = open('project-1')
    requests.start(1, 'http://localhost:5173/old')

    guests.set('project-1', new FakeGuest())
    network.guestChanged('project-1')
    expect(network.read('project-1', {}).entries).toEqual([])
    requests.complete(1, 500)
    requests.start(2, 'http://localhost:5173/new')
    const read = network.read('project-1', {})
    expect(read.entries.map((entry) => [entry.seq, entry.url])).toEqual([
      [2, 'http://localhost:5173/new']
    ])
    expect(read.dropped).toBe(0)

    guests.delete('project-1')
    network.guestChanged('project-1')
    expect(requests.registered()).toEqual([])
    expect(network.read('project-1', {}).entries).toEqual([])
  })

  it('treats a destroyed guest as gone', () => {
    const { network, guests, open } = setup()
    const requests = open('project-1')
    guests.get('project-1')!.destroyed = true
    network.guestChanged('project-1')
    expect(requests.registered()).toEqual([])
  })

  it('reads an empty log for a project it never saw', () => {
    const { network } = setup()
    expect(network.read('unknown', {})).toEqual({
      entries: [],
      cursor: 0,
      more: false,
      dropped: 0
    })
  })

  it('removes every listener on dispose', () => {
    const { network, open } = setup()
    const first = open('project-1')
    const second = open('project-2')
    expect(first.registered()).toHaveLength(6)
    network.dispose()
    expect(first.registered()).toEqual([])
    expect(second.registered()).toEqual([])
  })

  it('skips requests without an id and keeps every entry decodable', () => {
    const { network, open } = setup()
    const requests = open('project-1')
    requests.emit('beforeRequest', { url: 'http://localhost:5173/', method: 'GET' })
    requests.start(1, 'http://localhost:5173/odd')
    requests.complete(1, 200.5 as number)
    const read = network.read('project-1', {})
    expect(read.entries.map((entry) => entry.requestId)).toEqual([1])
    expect(read.entries[0]?.statusCode).toBeNull()
    expect(read.entries.every((entry) => decodePreviewNetworkEntry(entry) !== null)).toBe(true)
    expect(requests.callbacks).toHaveLength(2)
  })

  describe('pushes', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    function pushing(): {
      batches: PreviewNetworkBatch[]
    } & ReturnType<typeof setup> {
      vi.useFakeTimers()
      const batches: PreviewNetworkBatch[] = []
      return { batches, ...setup({ emit: (batch) => batches.push(batch) }) }
    }

    it('sends new and updated entries in one batch per interval per project', () => {
      const { batches, open } = pushing()
      const first = open('project-1')
      const second = open('project-2')
      first.start(1, 'http://localhost:5173/a')
      first.start(2, 'http://localhost:5173/b')
      first.complete(1, 200)
      second.start(1, 'http://localhost:3000/')
      expect(batches).toEqual([])

      vi.advanceTimersByTime(100)
      expect(batches.map((batch) => batch.projectId)).toEqual(['project-1', 'project-2'])
      expect(batches[0]?.entries.map((entry) => [entry.seq, entry.pending])).toEqual([
        [1, false],
        [2, true]
      ])
      expect(batches[1]?.entries.map((entry) => entry.url)).toEqual(['http://localhost:3000/'])

      first.fail(2, 'net::ERR_ABORTED')
      vi.advanceTimersByTime(99)
      expect(batches).toHaveLength(2)
      vi.advanceTimersByTime(1)
      expect(batches).toHaveLength(3)
      expect(batches[2]).toMatchObject({ projectId: 'project-1' })
      expect(batches[2]?.entries.map((entry) => [entry.seq, entry.error])).toEqual([
        [2, 'net::ERR_ABORTED']
      ])

      vi.advanceTimersByTime(1_000)
      expect(batches).toHaveLength(3)
    })

    it('never sends entries of a log that was cleared or dropped', () => {
      const { batches, guests, network, open } = pushing()
      const requests = open('project-1')
      requests.start(1, 'http://localhost:5173/old')
      guests.set('project-1', new FakeGuest())
      network.guestChanged('project-1')
      requests.start(2, 'http://localhost:5173/new')
      vi.advanceTimersByTime(100)
      expect(batches.flatMap((batch) => batch.entries.map((entry) => entry.seq))).toEqual([2])
    })

    it('says the log started over when the guest is replaced or closed', () => {
      const { batches, guests, network, open } = pushing()
      const requests = open('project-1')
      requests.start(1, 'http://localhost:5173/old')
      vi.advanceTimersByTime(100)
      expect(batches.map((batch) => batch.reset)).toEqual([true])

      requests.complete(1, 200)
      vi.advanceTimersByTime(100)
      expect(batches.at(-1)).toMatchObject({ reset: false, dropped: 0 })

      guests.set('project-1', new FakeGuest())
      network.guestChanged('project-1')
      requests.start(2, 'http://localhost:5173/new')
      vi.advanceTimersByTime(100)
      expect(batches.at(-1)).toMatchObject({ projectId: 'project-1', reset: true, dropped: 0 })
      expect(batches.at(-1)?.entries.map((entry) => entry.seq)).toEqual([2])

      guests.delete('project-1')
      network.guestChanged('project-1')
      vi.advanceTimersByTime(100)
      expect(batches.at(-1)).toEqual({
        projectId: 'project-1',
        reset: true,
        entries: [],
        dropped: 0
      })
    })

    it('counts the entries dropped before they could be sent', () => {
      vi.useFakeTimers()
      const batches: PreviewNetworkBatch[] = []
      const { open } = setup({ capacity: 2, emit: (batch) => batches.push(batch) })
      const requests = open('project-1')
      vi.advanceTimersByTime(100)
      requests.start(1, 'http://localhost:5173/a')
      requests.start(2, 'http://localhost:5173/b')
      requests.start(3, 'http://localhost:5173/c')
      requests.start(4, 'http://localhost:5173/d')
      vi.advanceTimersByTime(100)
      expect(batches.at(-1)).toMatchObject({ reset: false, dropped: 2 })
      expect(batches.at(-1)?.entries.map((entry) => entry.seq)).toEqual([3, 4])

      requests.start(5, 'http://localhost:5173/e')
      vi.advanceTimersByTime(100)
      expect(batches.at(-1)).toMatchObject({ reset: false, dropped: 0 })
      expect(batches.at(-1)?.entries.map((entry) => entry.seq)).toEqual([5])
    })

    it('sends nothing after dispose', () => {
      const { batches, network, open } = pushing()
      open('project-1').start(1, 'http://localhost:5173/')
      network.dispose()
      vi.advanceTimersByTime(1_000)
      expect(batches).toEqual([])
    })
  })
})
