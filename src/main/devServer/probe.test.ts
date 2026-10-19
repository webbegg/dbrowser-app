import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'

import { httpProbe } from './probe'

describe('httpProbe', () => {
  let server: Server | null = null

  afterEach(async () => {
    server?.closeAllConnections()
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    server = null
  })

  async function listen(handler: Parameters<typeof createServer>[1]): Promise<string> {
    server = createServer(handler)
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/`
  }

  it('treats any HTTP response as ready, even a 404', async () => {
    const url = await listen((_req, res) => {
      res.statusCode = 404
      res.end()
    })
    expect(await httpProbe(url)).toBe(true)
  })

  it('is false when nothing listens', async () => {
    const url = await listen((_req, res) => res.end())
    await new Promise<void>((resolve) => server!.close(() => resolve()))
    expect(await httpProbe(url)).toBe(false)
  })

  it('is false when the server does not answer within the timeout', async () => {
    const url = await listen(() => {
      // Never respond.
    })
    expect(await httpProbe(url, 50)).toBe(false)
  })

  it('is false for a malformed URL or another scheme', async () => {
    expect(await httpProbe('not a url')).toBe(false)
    expect(await httpProbe('ftp://127.0.0.1/')).toBe(false)
  })
})
