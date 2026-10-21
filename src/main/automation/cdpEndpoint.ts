/**
 * The loopback CDP endpoint. Playwright's `connectOverCDP` takes a WebSocket
 * URL, so each project's embedded browser is reachable at
 * `ws://127.0.0.1:<port>/cdp/<token>`, where the port is ephemeral and the
 * token is a random, unguessable path minted per project. Every connection
 * becomes a client of the project's debugger lease (`debuggerLease.ts`),
 * which only reaches that project's guest.
 *
 * The server listens on 127.0.0.1 only and starts on the first `url` call.
 * An upgrade is refused (before any debugger attaches) when its `Host` is
 * not this loopback server or it carries a non-loopback `Origin` (DNS
 * rebinding, web pages), when its path is not a current token (404), or
 * when the lease refuses (409, e.g. DevTools are open). Plain HTTP requests
 * get 404: there is no `/json` discovery, the WebSocket URL is enough.
 *
 * A project's token is rotated when its lease ends (the last client left,
 * the guest went away, DevTools opened) and when its guest changes, so a
 * URL works for one lease; callers ask for the URL again before connecting.
 * Main only: neither the URL nor the token is sent to the renderer.
 */
import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'

import { CdpLeaseError, type CdpClient, type DebuggerLeases } from './debuggerLease'

const LOOPBACK_HOST = '127.0.0.1'
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]'])
const PATH_PREFIX = '/cdp/'
/** "Going away": the page or its lease is gone. */
const CLOSE_LEASE_ENDED = 1001
/** WebSocket close reasons are capped at 123 UTF-8 bytes. */
const MAX_CLOSE_REASON_BYTES = 123

export interface CdpEndpointOptions {
  readonly leases: DebuggerLeases
  /** Mints a path token; 256 random bits by default. */
  readonly randomToken?: () => string
  /** The port to listen on; 0 (ephemeral) by default. */
  readonly port?: number
  readonly warn?: (message: string, cause?: unknown) => void
}

export interface CdpEndpoint {
  /**
   * The project's CDP WebSocket URL, starting the server on first use.
   * Rejects with `CdpLeaseError` when the project cannot be driven now (no
   * open browser, DevTools open), so callers learn why before connecting.
   */
  url(projectId: string): Promise<string>
  /** Ends the project's lease if its guest changed and rotates its token. */
  guestChanged(projectId: string): void
  /** Ends every lease and stops listening. Idempotent. */
  close(): Promise<void>
}

/** Whether a `Host` header names this loopback server. */
export function isLoopbackHost(host: string | undefined, port: number): boolean {
  if (host === undefined) return false
  return [...LOOPBACK_HOSTNAMES].some((name) => host === `${name}:${port}`)
}

/** Whether an `Origin` header is an http(s) loopback origin. */
export function isLoopbackOrigin(origin: string): boolean {
  try {
    const url = new URL(origin)
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      LOOPBACK_HOSTNAMES.has(url.hostname)
    )
  } catch {
    return false
  }
}

/** The longest prefix of `text` that fits in `maxBytes` of UTF-8, never splitting a code point. */
export function truncateUtf8(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text) <= maxBytes) return text
  let bytes = 0
  let end = 0
  for (const char of text) {
    bytes += Buffer.byteLength(char)
    if (bytes > maxBytes) break
    end += char.length
  }
  return text.slice(0, end)
}

/** Writes a plain HTTP refusal on an upgrade socket and closes it. */
function refuse(socket: Duplex, status: number, statusText: string, message: string): void {
  const body = `${message}\n`
  socket.write(
    `HTTP/1.1 ${status} ${statusText}\r\n` +
      'Connection: close\r\n' +
      'Content-Type: text/plain; charset=utf-8\r\n' +
      `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`
  )
  socket.destroy()
}

export function createCdpEndpoint(options: CdpEndpointOptions): CdpEndpoint {
  const { leases } = options
  const warn = options.warn ?? ((message, cause) => console.warn(message, cause))
  const randomToken = options.randomToken ?? (() => randomBytes(32).toString('base64url'))
  const tokens = new Map<string, string>()
  const projectsByToken = new Map<string, string>()
  const sockets = new Set<WebSocket>()
  const wss = new WebSocketServer({ noServer: true })
  let started: Promise<{ server: Server; port: number }> | null = null
  let closed = false

  const rotate = (projectId: string): void => {
    const token = tokens.get(projectId)
    if (token === undefined) return
    tokens.delete(projectId)
    projectsByToken.delete(token)
  }
  const stopListening = leases.onLeaseEnd(rotate)

  const projectForPath = (rawUrl: string | undefined): string | null => {
    let pathname: string
    try {
      pathname = new URL(rawUrl ?? '/', `http://${LOOPBACK_HOST}`).pathname
    } catch {
      // A request target such as `//[` is not a URL; it names no project.
      return null
    }
    if (!pathname.startsWith(PATH_PREFIX)) return null
    return projectsByToken.get(pathname.slice(PATH_PREFIX.length)) ?? null
  }

  const upgrade = (port: number, req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on('error', () => undefined)
    const origin = req.headers.origin
    if (
      !isLoopbackHost(req.headers.host, port) ||
      (origin !== undefined && !isLoopbackOrigin(origin))
    ) {
      refuse(socket, 403, 'Forbidden', 'Forbidden.')
      return
    }
    const projectId = projectForPath(req.url)
    if (projectId === null) {
      refuse(socket, 404, 'Not Found', 'Not found.')
      return
    }

    let opened: WebSocket | null = null
    let client: CdpClient
    try {
      client = leases.connect(projectId, {
        send: (message) => {
          if (opened && opened.readyState === opened.OPEN) opened.send(message)
        },
        close: (reason) => {
          if (opened) opened.close(CLOSE_LEASE_ENDED, truncateUtf8(reason, MAX_CLOSE_REASON_BYTES))
          else socket.destroy()
        }
      })
    } catch (cause) {
      if (cause instanceof CdpLeaseError) {
        refuse(socket, 409, 'Conflict', cause.message)
      } else {
        warn('Could not connect a CDP client.', cause)
        refuse(socket, 500, 'Internal Server Error', 'Could not connect.')
      }
      return
    }

    // A handshake that fails or is dropped never reaches the callback.
    const abandon = (): void => client.disconnect()
    socket.once('close', abandon)
    wss.handleUpgrade(req, socket, head, (ws) => {
      socket.off('close', abandon)
      opened = ws
      sockets.add(ws)
      ws.on('message', (data, isBinary) => {
        if (!isBinary) client.receive(data.toString())
      })
      ws.on('close', () => {
        sockets.delete(ws)
        client.disconnect()
      })
      ws.on('error', () => undefined)
    })
  }

  const start = (): Promise<{ server: Server; port: number }> => {
    started ??= new Promise((resolve, reject) => {
      const server = createServer((_req, res) => {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not found.\n')
      })
      // A failed listen is forgotten so the next `url` call tries again.
      const failed = (cause: Error): void => {
        started = null
        reject(cause)
      }
      server.once('error', failed)
      server.listen(options.port ?? 0, LOOPBACK_HOST, () => {
        server.off('error', failed)
        server.on('error', (cause) => warn('The CDP endpoint failed.', cause))
        const { port } = server.address() as AddressInfo
        server.on('upgrade', (req, socket, head) => upgrade(port, req, socket, head))
        resolve({ server, port })
      })
    })
    return started
  }

  return {
    url: async (projectId) => {
      if (closed) throw new Error('The CDP endpoint is closed.')
      leases.check(projectId)
      const { port } = await start()
      let token = tokens.get(projectId)
      if (token === undefined) {
        token = randomToken()
        tokens.set(projectId, token)
        projectsByToken.set(token, projectId)
      }
      return `ws://${LOOPBACK_HOST}:${port}${PATH_PREFIX}${token}`
    },

    guestChanged: (projectId) => {
      leases.guestChanged(projectId)
      rotate(projectId)
    },

    close: async () => {
      if (closed) return
      closed = true
      stopListening()
      leases.dispose()
      for (const ws of sockets) ws.terminate()
      sockets.clear()
      tokens.clear()
      projectsByToken.clear()
      wss.close()
      if (!started) return
      const { server } = await started.catch(() => ({ server: null }))
      if (!server) return
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
    }
  }
}
