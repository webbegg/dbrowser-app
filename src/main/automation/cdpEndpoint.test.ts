import { request } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'

import { createCdpEndpoint, type CdpEndpoint } from './cdpEndpoint'
import {
  CdpLeaseError,
  type CdpClient,
  type CdpClientSink,
  type DebuggerLeases
} from './debuggerLease'

interface FakeClient {
  readonly projectId: string
  readonly sink: CdpClientSink
  readonly received: string[]
  disconnected: boolean
}

interface FakeLeases extends DebuggerLeases {
  readonly clients: FakeClient[]
  refusal: CdpLeaseError | null
  /** Ends the project's lease as the real leases do: close clients, then notify. */
  end(projectId: string, reason: string): void
}

function fakeLeases(): FakeLeases {
  const clients: FakeClient[] = []
  const listeners = new Set<(projectId: string) => void>()
  const leases: FakeLeases = {
    clients,
    refusal: null,
    connect: (projectId, sink): CdpClient => {
      if (leases.refusal) throw leases.refusal
      const client: FakeClient = { projectId, sink, received: [], disconnected: false }
      clients.push(client)
      return {
        receive: (raw) => client.received.push(raw),
        disconnect: () => {
          client.disconnected = true
        }
      }
    },
    check: () => {
      if (leases.refusal) throw leases.refusal
    },
    guestChanged: vi.fn(),
    clientCount: (projectId) =>
      clients.filter((client) => client.projectId === projectId && !client.disconnected).length,
    onLeaseEnd: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose: vi.fn(),
    end: (projectId, reason) => {
      for (const client of clients) {
        if (client.projectId === projectId && !client.disconnected) client.sink.close(reason)
      }
      for (const listener of listeners) listener(projectId)
    }
  }
  return leases
}

let endpoint: CdpEndpoint | null = null
const sockets: WebSocket[] = []

afterEach(async () => {
  for (const socket of sockets) socket.terminate()
  sockets.length = 0
  await endpoint?.close()
  endpoint = null
})

function setup(): { endpoint: CdpEndpoint; leases: FakeLeases } {
  const leases = fakeLeases()
  let sequence = 0
  endpoint = createCdpEndpoint({ leases, randomToken: () => `token-${++sequence}` })
  return { endpoint, leases }
}

/** Opens a socket and resolves once it is open, or rejects with the refusal's status. */
function connect(url: string, options: WebSocket.ClientOptions = {}): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, options)
    sockets.push(socket)
    socket.once('open', () => resolve(socket))
    socket.once('unexpected-response', (_request, response) =>
      reject(new Error(`status ${response.statusCode}`))
    )
    socket.once('error', reject)
  })
}

function nextMessage(socket: WebSocket): Promise<string> {
  return new Promise((resolve) => socket.once('message', (data) => resolve(data.toString())))
}

function closed(socket: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) =>
    socket.once('close', (code, reason) => resolve({ code, reason: reason.toString() }))
  )
}

const until = async (condition: () => boolean): Promise<void> => {
  for (let attempt = 0; attempt < 100 && !condition(); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('createCdpEndpoint', () => {
  it('mints one loopback WebSocket URL per project', async () => {
    const { endpoint } = setup()
    const first = await endpoint.url('project-1')
    expect(first).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/cdp\/token-1$/)
    expect(await endpoint.url('project-1')).toBe(first)
    expect(await endpoint.url('project-2')).toMatch(/\/cdp\/token-2$/)
  })

  it('refuses to mint a URL for a project that cannot be leased', async () => {
    const { endpoint, leases } = setup()
    leases.refusal = new CdpLeaseError('NOT_REGISTERED', 'The browser is not open.')
    await expect(endpoint.url('project-1')).rejects.toMatchObject({ code: 'NOT_REGISTERED' })
  })

  it('relays messages both ways for a known path', async () => {
    const { endpoint, leases } = setup()
    const socket = await connect(await endpoint.url('project-1'))
    expect(leases.clients).toHaveLength(1)
    expect(leases.clients[0].projectId).toBe('project-1')

    socket.send('{"id":1,"method":"Browser.getVersion"}')
    await until(() => leases.clients[0].received.length > 0)
    expect(leases.clients[0].received).toEqual(['{"id":1,"method":"Browser.getVersion"}'])

    const message = nextMessage(socket)
    leases.clients[0].sink.send('{"id":1,"result":{}}')
    expect(await message).toBe('{"id":1,"result":{}}')
  })

  it('disconnects the lease client when the socket closes', async () => {
    const { endpoint, leases } = setup()
    const socket = await connect(await endpoint.url('project-1'))
    socket.close()
    await until(() => leases.clients[0].disconnected)
    expect(leases.clients[0].disconnected).toBe(true)
  })

  it('refuses an unknown path', async () => {
    const { endpoint } = setup()
    const url = await endpoint.url('project-1')
    await expect(connect(url.replace('token-1', 'token-9'))).rejects.toThrow('status 404')
    await expect(connect(url.replace('/cdp/token-1', '/'))).rejects.toThrow('status 404')
  })

  it('refuses a foreign Host header', async () => {
    const { endpoint, leases } = setup()
    const url = await endpoint.url('project-1')
    await expect(connect(url, { headers: { Host: 'attacker.example:80' } })).rejects.toThrow(
      'status 403'
    )
    expect(leases.clients).toHaveLength(0)
  })

  it('refuses a foreign Origin and accepts a loopback one', async () => {
    const { endpoint, leases } = setup()
    const url = await endpoint.url('project-1')
    await expect(connect(url, { origin: 'https://attacker.example' })).rejects.toThrow('status 403')
    await expect(connect(url, { origin: 'null' })).rejects.toThrow('status 403')
    await connect(url, { origin: 'http://localhost:5173' })
    expect(leases.clients).toHaveLength(1)
  })

  it('refuses the upgrade when the lease refuses', async () => {
    const { endpoint, leases } = setup()
    const url = await endpoint.url('project-1')
    leases.refusal = new CdpLeaseError('DEVTOOLS_OPEN', 'Close DevTools.')
    await expect(connect(url)).rejects.toThrow('status 409')
  })

  it('closes the socket with the reason when the lease ends, and rotates the path', async () => {
    const { endpoint, leases } = setup()
    const url = await endpoint.url('project-1')
    const socket = await connect(url)
    const done = closed(socket)
    leases.end('project-1', 'The page was closed.')
    expect(await done).toEqual({ code: 1001, reason: 'The page was closed.' })

    const next = await endpoint.url('project-1')
    expect(next).not.toBe(url)
    await expect(connect(url)).rejects.toThrow('status 404')
  })

  it('rotates the path and ends the lease when the guest changes', async () => {
    const { endpoint, leases } = setup()
    const url = await endpoint.url('project-1')
    endpoint.guestChanged('project-1')
    expect(leases.guestChanged).toHaveBeenCalledWith('project-1')
    expect(await endpoint.url('project-1')).not.toBe(url)
  })

  it('answers plain HTTP requests with 404', async () => {
    const { endpoint } = setup()
    const url = new URL(await endpoint.url('project-1'))
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        { host: '127.0.0.1', port: url.port, path: '/json/version' },
        (response) => {
          response.resume()
          resolve(response.statusCode)
        }
      )
      req.on('error', reject)
      req.end()
    })
    expect(status).toBe(404)
  })

  it('ends every lease and stops listening on close', async () => {
    const { endpoint, leases } = setup()
    const url = await endpoint.url('project-1')
    await endpoint.close()
    expect(leases.dispose).toHaveBeenCalled()
    await expect(connect(url)).rejects.toThrow()
  })
})
