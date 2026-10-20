// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Minimal JSON-RPC client for `codex app-server` over stdio.
 *
 * Wire format (from upstream `packages/effect-codex-app-server/src/protocol.ts`):
 * one JSON object per line, no `jsonrpc` field; requests carry a numeric `id`
 * starting at 1 and omit `params` when there are none; responses carry
 * `result` or `error: { code, message, data? }`; messages with `method` and an
 * `id` are server-initiated requests, and with `method` but no `id` are
 * notifications.
 *
 * Plain-TypeScript rewrite of the upstream Effect protocol, reduced to what a
 * status probe needs: server-initiated requests are answered with "method not
 * found" (-32601) because the probe registers no handlers, and lines that are
 * not JSON are ignored instead of terminating the session.
 */
import type { Readable } from 'node:stream'

export type JsonRpcId = string | number

export interface CodexAppServerNotification {
  readonly method: string
  readonly params?: unknown
}

export interface CodexAppServerOutput {
  write(chunk: string): unknown
}

export interface CodexAppServerClientOptions {
  /** The app-server's stdout. */
  readonly input: Readable
  /** The app-server's stdin. */
  readonly output: CodexAppServerOutput
  readonly onNotification?: (notification: CodexAppServerNotification) => void
}

interface JsonRpcErrorShape {
  readonly code: number
  readonly message: string
  readonly data?: unknown
}

/** The server answered a request with a JSON-RPC error. */
export class CodexAppServerRequestError extends Error {
  readonly code: number
  readonly method: string
  readonly data: unknown

  constructor(method: string, error: JsonRpcErrorShape) {
    super(`Codex app-server request ${method} failed: ${error.message}`)
    this.name = 'CodexAppServerRequestError'
    this.code = error.code
    this.method = method
    this.data = error.data
  }
}

/** The session ended (output closed or the client was closed) before an answer. */
export class CodexAppServerClosedError extends Error {
  constructor(message = 'Codex app-server closed the connection.') {
    super(message)
    this.name = 'CodexAppServerClosedError'
  }
}

interface PendingRequest {
  readonly method: string
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isJsonRpcId(value: unknown): value is JsonRpcId {
  return typeof value === 'string' || typeof value === 'number'
}

function isErrorShape(value: unknown): value is JsonRpcErrorShape {
  return isObject(value) && typeof value.code === 'number' && typeof value.message === 'string'
}

export class CodexAppServerClient {
  private readonly output: CodexAppServerOutput
  private readonly onNotification: ((notification: CodexAppServerNotification) => void) | undefined
  private readonly pending = new Map<string, PendingRequest>()
  private remainder = ''
  private nextRequestId = 1
  private closedError: Error | null = null

  constructor(options: CodexAppServerClientOptions) {
    this.output = options.output
    this.onNotification = options.onNotification
    options.input.setEncoding('utf8')
    options.input.on('data', (chunk: string) => this.handleChunk(chunk))
    options.input.on('end', () => {
      this.handleLine(this.remainder)
      this.remainder = ''
      this.close(new CodexAppServerClosedError())
    })
    options.input.on('error', (error: Error) => this.close(error))
  }

  request(method: string, params?: unknown): Promise<unknown> {
    if (this.closedError) return Promise.reject(new CodexAppServerClosedError())
    const id = this.nextRequestId++
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(String(id), { method, resolve, reject })
      this.send({ id, method, ...(params !== undefined ? { params } : {}) })
    })
  }

  notify(method: string, params?: unknown): void {
    if (this.closedError) return
    this.send({ method, ...(params !== undefined ? { params } : {}) })
  }

  /** Rejects every pending request; later requests fail immediately. */
  close(reason: Error = new CodexAppServerClosedError()): void {
    if (this.closedError) return
    this.closedError = reason
    for (const request of this.pending.values()) request.reject(reason)
    this.pending.clear()
  }

  private send(message: Record<string, unknown>): void {
    try {
      this.output.write(`${JSON.stringify(message)}\n`)
    } catch (cause) {
      this.close(cause instanceof Error ? cause : new CodexAppServerClosedError())
    }
  }

  private handleChunk(chunk: string): void {
    let start = 0
    for (let newline = chunk.indexOf('\n'); newline !== -1; newline = chunk.indexOf('\n', start)) {
      const line = (this.remainder + chunk.slice(start, newline)).replace(/\r$/, '')
      this.remainder = ''
      start = newline + 1
      this.handleLine(line)
    }
    if (start < chunk.length) this.remainder += chunk.slice(start)
  }

  private handleLine(line: string): void {
    if (line.trim().length === 0) return
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (!isObject(message)) return

    if (typeof message.method === 'string') {
      if (isJsonRpcId(message.id)) {
        this.send({
          id: message.id,
          error: { code: -32601, message: `Method not found: ${message.method}` }
        })
      } else if (!('id' in message)) {
        this.onNotification?.({
          method: message.method,
          ...('params' in message ? { params: message.params } : {})
        })
      }
      return
    }

    if (!isJsonRpcId(message.id)) return
    const request = this.pending.get(String(message.id))
    if (!request) return
    this.pending.delete(String(message.id))
    if (message.error !== undefined) {
      request.reject(
        new CodexAppServerRequestError(
          request.method,
          isErrorShape(message.error)
            ? message.error
            : { code: -32603, message: 'Malformed error response' }
        )
      )
      return
    }
    request.resolve(message.result)
  }
}
