import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'

import {
  CodexAppServerClient,
  CodexAppServerClosedError,
  CodexAppServerRequestError
} from './codexAppServerProtocol'

interface Harness {
  readonly client: CodexAppServerClient
  readonly fromServer: PassThrough
  readonly written: string[]
  readonly sent: () => unknown[]
  readonly reply: (message: unknown) => void
}

function makeHarness(options: { onNotification?: (n: unknown) => void } = {}): Harness {
  const fromServer = new PassThrough()
  const written: string[] = []
  const client = new CodexAppServerClient({
    input: fromServer,
    output: {
      write: (chunk: string) => {
        written.push(chunk)
        return true
      }
    },
    ...(options.onNotification ? { onNotification: options.onNotification } : {})
  })
  const sent = (): unknown[] =>
    written
      .join('')
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line))
  const reply = (message: unknown): void => {
    fromServer.write(`${JSON.stringify(message)}\n`)
  }
  return { client, fromServer, written, sent, reply }
}

describe('CodexAppServerClient', () => {
  it('writes newline-delimited requests with incrementing ids starting at 1', () => {
    const { client, written, sent } = makeHarness()

    void client.request('initialize', { clientInfo: { name: 'dbrowser' } })
    void client.request('account/read', {})
    void client.request('noParams')

    expect(written.every((chunk) => chunk.endsWith('\n'))).toBe(true)
    expect(sent()).toEqual([
      { id: 1, method: 'initialize', params: { clientInfo: { name: 'dbrowser' } } },
      { id: 2, method: 'account/read', params: {} },
      { id: 3, method: 'noParams' }
    ])
  })

  it('resolves each request with the result that carries its id', async () => {
    const { client, reply } = makeHarness()

    const first = client.request('a')
    const second = client.request('b')
    reply({ id: 2, result: { value: 'b' } })
    reply({ id: 1, result: { value: 'a' } })

    await expect(first).resolves.toEqual({ value: 'a' })
    await expect(second).resolves.toEqual({ value: 'b' })
  })

  it('reassembles messages split across chunks and strips CRLF', async () => {
    const { client, fromServer } = makeHarness()

    const pending = client.request('initialize')
    fromServer.write('{"id":1,"res')
    fromServer.write('ult":{"userAgent":"codex/1.2.3"}}\r')
    fromServer.write('\n')

    await expect(pending).resolves.toEqual({ userAgent: 'codex/1.2.3' })
  })

  it('handles several messages in one chunk', async () => {
    const { client, fromServer } = makeHarness()

    const first = client.request('a')
    const second = client.request('b')
    fromServer.write('{"id":1,"result":1}\n{"id":2,"result":2}\n')

    await expect(first).resolves.toBe(1)
    await expect(second).resolves.toBe(2)
  })

  it('rejects a request with the protocol error from the server', async () => {
    const { client, reply } = makeHarness()

    const pending = client.request('account/read', {})
    reply({ id: 1, error: { code: -32600, message: 'Invalid request' } })

    const error = await pending.catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(CodexAppServerRequestError)
    expect(error).toMatchObject({ code: -32600, method: 'account/read' })
    expect((error as Error).message).toContain('Invalid request')
  })

  it('answers server-initiated requests with method not found', () => {
    const { reply, sent } = makeHarness()

    reply({ id: 'srv-1', method: 'item/commandExecution/requestApproval', params: {} })

    expect(sent()).toEqual([
      {
        id: 'srv-1',
        error: {
          code: -32601,
          message: 'Method not found: item/commandExecution/requestApproval'
        }
      }
    ])
  })

  it('passes notifications to the listener without replying', async () => {
    const notifications: unknown[] = []
    const { reply, sent } = makeHarness({ onNotification: (n) => notifications.push(n) })

    reply({ method: 'account/updated', params: { authMode: null } })
    await new Promise((resolve) => setImmediate(resolve))

    expect(notifications).toEqual([{ method: 'account/updated', params: { authMode: null } }])
    expect(sent()).toEqual([])
  })

  it('ignores blank and malformed lines', async () => {
    const { client, fromServer } = makeHarness()

    const pending = client.request('a')
    fromServer.write('\n   \nnot json\n{"id":1,"result":"ok"}\n')

    await expect(pending).resolves.toBe('ok')
  })

  it('writes notifications without an id', () => {
    const { client, sent } = makeHarness()

    client.notify('initialized')

    expect(sent()).toEqual([{ method: 'initialized' }])
  })

  it('rejects pending requests when the server output ends', async () => {
    const { client, fromServer } = makeHarness()

    const pending = client.request('initialize')
    fromServer.end()

    await expect(pending).rejects.toBeInstanceOf(CodexAppServerClosedError)
  })

  it('rejects pending and later requests once closed', async () => {
    const { client } = makeHarness()

    const pending = client.request('initialize')
    client.close(new Error('stopped'))

    await expect(pending).rejects.toThrow('stopped')
    await expect(client.request('account/read')).rejects.toBeInstanceOf(CodexAppServerClosedError)
  })
})
