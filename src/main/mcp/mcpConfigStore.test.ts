import { mkdtemp, readFile, rm, stat, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MCP_CONFIG_FILE_NAME, createMcpConfigStore, generateMcpToken } from './mcpConfigStore'

let directory: string
let filePath: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dbrowser-mcp-config-'))
  filePath = join(directory, MCP_CONFIG_FILE_NAME)
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('generateMcpToken', () => {
  it('mints 32 random bytes as base64url', () => {
    const token = generateMcpToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(token, 'base64url')).toHaveLength(32)
    expect(generateMcpToken()).not.toBe(token)
  })
})

describe('createMcpConfigStore', () => {
  it('starts with no port and a fresh token when the file is missing', async () => {
    const store = createMcpConfigStore({ filePath, randomToken: () => 'a'.repeat(43) })
    expect(await store.load()).toEqual({ port: null, token: 'a'.repeat(43) })
  })

  it('saves the port and token and reads them back', async () => {
    const store = createMcpConfigStore({ filePath })
    const token = generateMcpToken()
    await store.save({ port: 48123, token })
    expect(await createMcpConfigStore({ filePath }).load()).toEqual({ port: 48123, token })
    expect(JSON.parse(await readFile(filePath, 'utf8'))).toEqual({
      version: 1,
      port: 48123,
      token
    })
  })

  it.skipIf(process.platform === 'win32')('writes the file with mode 0600', async () => {
    const store = createMcpConfigStore({ filePath })
    await store.save({ port: 48123, token: generateMcpToken() })
    expect((await stat(filePath)).mode & 0o777).toBe(0o600)
  })

  it.skipIf(process.platform === 'win32')(
    'tightens a file that was readable by others',
    async () => {
      await writeFile(filePath, JSON.stringify({ version: 1, port: 1, token: 'b'.repeat(43) }))
      await chmod(filePath, 0o644)
      const store = createMcpConfigStore({ filePath })
      await store.save(await store.load())
      expect((await stat(filePath)).mode & 0o777).toBe(0o600)
    }
  )

  it('replaces a corrupt file with defaults and warns', async () => {
    await writeFile(filePath, '{nope')
    const warn = vi.fn()
    const store = createMcpConfigStore({ filePath, warn, randomToken: () => 'c'.repeat(43) })
    expect(await store.load()).toEqual({ port: null, token: 'c'.repeat(43) })
    expect(warn).toHaveBeenCalled()
  })

  it.each([
    ['a port out of range', { version: 1, port: 70000, token: 'd'.repeat(43) }, null, 'd'],
    ['a short token', { version: 1, port: 4000, token: 'short' }, 4000, 'e']
  ])('drops %s', async (_label, raw, port, fallback) => {
    await writeFile(filePath, JSON.stringify(raw))
    const store = createMcpConfigStore({ filePath, randomToken: () => fallback.repeat(43) })
    const config = await store.load()
    expect(config.port).toBe(port)
    if (raw.token.length === 43) expect(config.token).toBe(raw.token)
    else expect(config.token).toBe(fallback.repeat(43))
  })
})
