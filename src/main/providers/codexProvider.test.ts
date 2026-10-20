import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'

import {
  checkCodexProviderStatus,
  codexPlanLabel,
  parseCodexVersion,
  type CodexAppServerProcess
} from './codexProvider'

const NOW = new Date('2026-10-14T12:00:00.000Z')

type Handler = (params: unknown) => unknown

interface FakeServer {
  readonly process: CodexAppServerProcess
  readonly received: Array<Record<string, unknown>>
  readonly kill: ReturnType<typeof vi.fn>
  readonly stdout: PassThrough
}

/** A fake `codex app-server`: answers each request through its handler. */
function fakeServer(handlers: Record<string, Handler>): FakeServer {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const received: Array<Record<string, unknown>> = []
  let buffer = ''
  stdin.setEncoding('utf8')
  stdin.on('data', (chunk: string) => {
    buffer += chunk
    let newline = buffer.indexOf('\n')
    while (newline !== -1) {
      const message = JSON.parse(buffer.slice(0, newline)) as Record<string, unknown>
      buffer = buffer.slice(newline + 1)
      newline = buffer.indexOf('\n')
      received.push(message)
      if (message.id === undefined) continue
      const handler = handlers[message.method as string]
      if (!handler) continue
      const result = handler(message.params)
      const reply =
        result instanceof Error
          ? { id: message.id, error: { code: -32000, message: result.message } }
          : { id: message.id, result }
      stdout.write(`${JSON.stringify(reply)}\n`)
    }
  })
  const kill = vi.fn(() => true)
  return { process: { stdin, stdout, kill }, received, kill, stdout }
}

const initialize: Handler = () => ({
  codexHome: '/Users/someone/.codex',
  platformFamily: 'unix',
  platformOs: 'macos',
  userAgent: 'dbrowser/0.50.0 (Mac OS 15.6.0; arm64) vscode/1.0.0'
})

describe('parseCodexVersion', () => {
  it('reads the token after the first slash', () => {
    expect(parseCodexVersion('codex_cli_rs/0.50.0 (Mac OS 15.6.0; arm64)')).toBe('0.50.0')
    expect(parseCodexVersion('no-slash')).toBeNull()
  })
})

describe('codexPlanLabel', () => {
  it('labels known plans and ignores unknown slugs', () => {
    expect(codexPlanLabel('plus')).toBe('ChatGPT Plus Subscription')
    expect(codexPlanLabel('enterprise')).toBe('ChatGPT Enterprise Subscription')
    expect(codexPlanLabel('mystery')).toBeUndefined()
  })
})

describe('checkCodexProviderStatus', () => {
  it('reports a signed-in ChatGPT account as ready without exposing the email', async () => {
    const server = fakeServer({
      initialize,
      'account/read': () => ({
        account: { type: 'chatgpt', email: 'someone@example.com', planType: 'plus' },
        requiresOpenaiAuth: true
      })
    })

    const snapshot = await checkCodexProviderStatus({
      spawnAppServer: async () => server.process,
      clientVersion: '1.0.0',
      now: () => NOW
    })

    expect(snapshot).toEqual({
      provider: 'codex',
      displayName: 'Codex',
      installed: true,
      version: '0.50.0',
      status: 'ready',
      auth: { status: 'authenticated', label: 'ChatGPT Plus Subscription' },
      message: null,
      checkedAt: NOW.toISOString()
    })
    expect(JSON.stringify(snapshot)).not.toContain('example.com')
    expect(server.received.map((message) => message.method)).toEqual([
      'initialize',
      'initialized',
      'account/read'
    ])
    expect(server.received[0]?.params).toEqual({
      clientInfo: { name: 'dbrowser', title: 'dbrowser', version: '1.0.0' },
      capabilities: { experimentalApi: true }
    })
    expect(server.received[2]?.params).toEqual({})
    expect(server.kill).toHaveBeenCalled()
  })

  it('reports a missing account that requires OpenAI auth as signed out', async () => {
    const server = fakeServer({
      initialize,
      'account/read': () => ({ account: null, requiresOpenaiAuth: true })
    })

    await expect(
      checkCodexProviderStatus({ spawnAppServer: async () => server.process, now: () => NOW })
    ).resolves.toMatchObject({
      installed: true,
      version: '0.50.0',
      status: 'error',
      auth: { status: 'unauthenticated' },
      message: 'Codex CLI is not authenticated. Run `codex login` and try again.'
    })
    expect(server.kill).toHaveBeenCalled()
  })

  it('reports a provider that needs no OpenAI auth as ready with unknown auth', async () => {
    const server = fakeServer({
      initialize,
      'account/read': () => ({ requiresOpenaiAuth: false })
    })

    await expect(
      checkCodexProviderStatus({ spawnAppServer: async () => server.process, now: () => NOW })
    ).resolves.toMatchObject({ status: 'ready', auth: { status: 'unknown' } })
  })

  it('labels an API key account', async () => {
    const server = fakeServer({
      initialize,
      'account/read': () => ({ account: { type: 'apiKey' }, requiresOpenaiAuth: true })
    })

    await expect(
      checkCodexProviderStatus({ spawnAppServer: async () => server.process, now: () => NOW })
    ).resolves.toMatchObject({
      status: 'ready',
      auth: { status: 'authenticated', label: 'OpenAI API Key' }
    })
  })

  it('reports a missing CLI as not installed', async () => {
    const snapshot = await checkCodexProviderStatus({
      spawnAppServer: async () => {
        throw Object.assign(new Error('spawn codex ENOENT'), { code: 'ENOENT' })
      },
      now: () => NOW
    })

    expect(snapshot).toEqual({
      provider: 'codex',
      displayName: 'Codex',
      installed: false,
      version: null,
      status: 'error',
      auth: { status: 'unknown' },
      message:
        'Could not start Codex CLI (`codex`). Installing ChatGPT or Codex desktop may not add codex to PATH.',
      checkedAt: NOW.toISOString()
    })
  })

  it('reports other spawn failures as installed but failing', async () => {
    await expect(
      checkCodexProviderStatus({
        spawnAppServer: async () => {
          throw Object.assign(new Error('spawn codex EACCES'), { code: 'EACCES' })
        },
        now: () => NOW
      })
    ).resolves.toMatchObject({
      installed: true,
      status: 'error',
      message: 'Codex app-server provider probe failed: spawn codex EACCES.'
    })
  })

  it('times out and kills an app-server that never answers', async () => {
    const server = fakeServer({})

    await expect(
      checkCodexProviderStatus({
        spawnAppServer: async () => server.process,
        timeoutMs: 50,
        now: () => NOW
      })
    ).resolves.toMatchObject({
      installed: true,
      status: 'error',
      auth: { status: 'unknown' },
      message: 'Timed out while checking Codex app-server provider status.'
    })
    expect(server.kill).toHaveBeenCalled()
  })

  it('reports an app-server that exits before answering', async () => {
    const server = fakeServer({})
    setImmediate(() => server.stdout.end())

    await expect(
      checkCodexProviderStatus({ spawnAppServer: async () => server.process, now: () => NOW })
    ).resolves.toMatchObject({
      installed: true,
      status: 'error',
      message: 'Codex app-server provider probe failed: Codex app-server closed the connection.'
    })
  })

  it('reports a failed account request', async () => {
    const server = fakeServer({
      initialize,
      'account/read': () => new Error('auth storage unavailable')
    })

    await expect(
      checkCodexProviderStatus({ spawnAppServer: async () => server.process, now: () => NOW })
    ).resolves.toMatchObject({
      installed: true,
      status: 'error',
      message:
        'Codex app-server provider probe failed: Codex app-server request account/read failed: auth storage unavailable.'
    })
  })
})
