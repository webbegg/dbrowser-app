import { describe, expect, it } from 'vitest'

import {
  MAX_LOCAL_SERVERS,
  decodeDiscoveredLocalServer,
  decodeLocalServersSnapshot,
  httpUrlPort,
  type DiscoveredLocalServer
} from './localServers'

const SERVER: DiscoveredLocalServer = {
  host: 'localhost',
  port: 5173,
  url: 'http://localhost:5173',
  processName: 'node',
  pid: 4242
}

describe('decodeDiscoveredLocalServer', () => {
  it('keeps a loopback server and drops unknown fields', () => {
    expect(decodeDiscoveredLocalServer({ ...SERVER, terminal: null, cwd: '/' })).toEqual(SERVER)
  })

  it('accepts https, explicit loopback addresses and unknown owners', () => {
    expect(
      decodeDiscoveredLocalServer({
        ...SERVER,
        url: 'https://127.0.0.1:5173',
        processName: null,
        pid: null
      })
    ).toEqual({ ...SERVER, url: 'https://127.0.0.1:5173', processName: null, pid: null })
    expect(decodeDiscoveredLocalServer({ ...SERVER, url: 'http://[::1]:5173/' })?.url).toBe(
      'http://[::1]:5173/'
    )
  })

  it('refuses a URL that is not loopback http(s) on the same port', () => {
    for (const url of [
      'https://example.com:5173',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'http://localhost:3000',
      'http://localhost',
      'not a url'
    ]) {
      expect(decodeDiscoveredLocalServer({ ...SERVER, url })).toBeNull()
    }
  })

  it('refuses malformed ports, pids, names and hosts', () => {
    expect(decodeDiscoveredLocalServer({ ...SERVER, port: 0 })).toBeNull()
    expect(decodeDiscoveredLocalServer({ ...SERVER, port: 65536 })).toBeNull()
    expect(decodeDiscoveredLocalServer({ ...SERVER, port: '5173' })).toBeNull()
    expect(decodeDiscoveredLocalServer({ ...SERVER, pid: 0 })).toBeNull()
    expect(decodeDiscoveredLocalServer({ ...SERVER, pid: 1.5 })).toBeNull()
    expect(decodeDiscoveredLocalServer({ ...SERVER, processName: '' })).toBeNull()
    expect(decodeDiscoveredLocalServer({ ...SERVER, processName: 'x'.repeat(257) })).toBeNull()
    expect(decodeDiscoveredLocalServer({ ...SERVER, host: '' })).toBeNull()
    expect(decodeDiscoveredLocalServer(null)).toBeNull()
    expect(decodeDiscoveredLocalServer([SERVER])).toBeNull()
  })
})

describe('decodeLocalServersSnapshot', () => {
  it('keeps the valid servers of a snapshot', () => {
    expect(
      decodeLocalServersSnapshot({
        servers: [SERVER, { ...SERVER, url: 'file:///' }],
        scannedAt: '2026-10-20T10:00:00.000Z',
        extra: true
      })
    ).toEqual({ servers: [SERVER], scannedAt: '2026-10-20T10:00:00.000Z' })
  })

  it('caps the number of servers', () => {
    const servers = Array.from({ length: MAX_LOCAL_SERVERS + 5 }, (_, index) => ({
      ...SERVER,
      port: 3000 + index,
      url: `http://localhost:${3000 + index}`
    }))
    expect(decodeLocalServersSnapshot({ servers, scannedAt: '' })?.servers).toHaveLength(
      MAX_LOCAL_SERVERS
    )
  })

  it('refuses a snapshot without a server list or a scan time', () => {
    expect(decodeLocalServersSnapshot({ scannedAt: '' })).toBeNull()
    expect(decodeLocalServersSnapshot({ servers: [] })).toBeNull()
    expect(decodeLocalServersSnapshot('servers')).toBeNull()
  })
})

describe('httpUrlPort', () => {
  it('reads the explicit port, else the scheme’s default', () => {
    expect(httpUrlPort('http://localhost:5173/')).toBe(5173)
    expect(httpUrlPort('https://127.0.0.1:8443')).toBe(8443)
    expect(httpUrlPort('http://localhost/')).toBe(80)
    expect(httpUrlPort('https://localhost')).toBe(443)
    expect(httpUrlPort(new URL('http://[::1]:3000/app'))).toBe(3000)
  })

  it('has none for a malformed or non-http(s) URL', () => {
    expect(httpUrlPort('not a url')).toBeNull()
    expect(httpUrlPort('file:///index.html')).toBeNull()
    expect(httpUrlPort('ws://localhost:5173')).toBeNull()
  })
})
