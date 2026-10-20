// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { describe, expect, it, vi } from 'vitest'

import {
  createPortScanner,
  execFileText,
  isWebPageResponse,
  parseLsofOutput,
  parseProcNetTcp,
  parseWindowsListenerOutput,
  portOfUrl,
  WEB_PROBE_CACHE_TTL_MS,
  type ExecFileText,
  type PortScannerDependencies,
  type PortScannerFileSystem
} from './portScanner'

const LSOF_ARGS = ['-iTCP', '-sTCP:LISTEN', '-P', '-n', '-F', 'pcn']

function html(status = 200, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 || status === 304 ? null : 'hello', {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers }
  })
}

function enoent(): NodeJS.ErrnoException {
  return Object.assign(new Error('spawn lsof ENOENT'), { code: 'ENOENT' })
}

/** A file system with nothing in it, like a host without `/proc`. */
const NO_PROC: PortScannerFileSystem = {
  readFile: () => Promise.reject(enoent()),
  readDir: () => Promise.reject(enoent()),
  readLink: () => Promise.reject(enoent())
}

function scanner(overrides: Partial<PortScannerDependencies> = {}): {
  scan: () => ReturnType<ReturnType<typeof createPortScanner>['scan']>
  exec: ReturnType<typeof vi.fn<ExecFileText>>
  fetch: ReturnType<typeof vi.fn<PortScannerDependencies['fetch']>>
  advance: (ms: number) => void
} {
  let now = 1_000
  const exec =
    (overrides.exec as ReturnType<typeof vi.fn<ExecFileText>> | undefined) ??
    vi.fn<ExecFileText>(async () => ({
      stdout: 'p4242\ncnode\nf12\nn127.0.0.1:5173\n',
      exitCode: 0
    }))
  const fetch =
    (overrides.fetch as ReturnType<typeof vi.fn<PortScannerDependencies['fetch']>> | undefined) ??
    vi.fn<PortScannerDependencies['fetch']>(async () => html())
  const instance = createPortScanner({
    platform: 'darwin',
    fs: NO_PROC,
    now: () => now,
    excludedPids: () => new Set(),
    excludedPorts: () => new Set(),
    probeTimeoutMs: 1_000,
    ...overrides,
    exec,
    fetch
  })
  return {
    scan: () => instance.scan(),
    exec,
    fetch,
    advance: (ms) => {
      now += ms
    }
  }
}

function requestedUrls(
  fetch: ReturnType<typeof vi.fn<PortScannerDependencies['fetch']>>
): string[] {
  return fetch.mock.calls.map(([url]) => url)
}

describe('parseLsofOutput', () => {
  it('reads every loopback or wildcard listener with its process', () => {
    const raw = [
      'p100',
      'cnode',
      'f20',
      'n*:5173',
      'f21',
      'n[::1]:5174',
      'p200',
      'cpython3',
      'n127.0.0.1:8000',
      'n192.168.1.10:9000',
      'nlocalhost:8001 (LISTEN)',
      'p300',
      'n[::]:3000',
      'n*:notaport',
      'n127.0.0.1:70000'
    ].join('\n')
    expect(parseLsofOutput(raw)).toEqual([
      { port: 5173, pid: 100, processName: 'node' },
      { port: 5174, pid: 100, processName: 'node' },
      { port: 8000, pid: 200, processName: 'python3' },
      { port: 8001, pid: 200, processName: 'python3' },
      { port: 3000, pid: 300, processName: null }
    ])
  })

  it('reads nothing from empty output', () => {
    expect(parseLsofOutput('')).toEqual([])
  })
})

// /proc/net/tcp: 127.0.0.1:8765 and 0.0.0.0:22 listening, an established
// connection, and a non-loopback listener; /proc/net/tcp6 adds [::]:3001.
const PROC_NET_TCP = `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100007F:223D 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 5001 1 0000000000000000 100 0 0 10 0
   1: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 5002 1 0000000000000000 100 0 0 10 0
   2: 0100007F:223D 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1000        0 5003 1 0000000000000000 20 4 30 10 -1
   3: 0A00000F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 5005 1 0000000000000000 100 0 0 10 0
`
const PROC_NET_TCP6 = `  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000000000000000000000000000:0BB9 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 5004 1 0000000000000000 100 0 0 10 0
`

describe('parseProcNetTcp', () => {
  it('reads listening loopback and wildcard sockets with their inodes', () => {
    expect(parseProcNetTcp(PROC_NET_TCP)).toEqual([
      { port: 8765, inode: '5001' },
      { port: 22, inode: '5002' }
    ])
    expect(parseProcNetTcp(PROC_NET_TCP6)).toEqual([{ port: 3001, inode: '5004' }])
  })
})

describe('parseWindowsListenerOutput', () => {
  it('reads loopback and wildcard listeners from the PowerShell lines', () => {
    const raw = [
      '127.0.0.1|5173|100|node',
      '::|3000|200|',
      '::1|3001|0|ghost',
      '10.0.0.5|9000|300|svc',
      'garbage'
    ].join('\r\n')
    expect(parseWindowsListenerOutput(raw)).toEqual([
      { port: 5173, pid: 100, processName: 'node' },
      { port: 3000, pid: 200, processName: null },
      { port: 3001, pid: null, processName: 'ghost' }
    ])
  })
})

describe('isWebPageResponse', () => {
  it('accepts HTML documents and redirects to somewhere', () => {
    expect(isWebPageResponse(200, new Headers({ 'content-type': 'text/html' }))).toBe(true)
    expect(
      isWebPageResponse(
        200,
        new Headers({ 'content-type': 'application/xhtml+xml; charset=utf-8' })
      )
    ).toBe(true)
    for (const status of [301, 302, 303, 307, 308]) {
      expect(isWebPageResponse(status, new Headers({ location: '/login' }))).toBe(true)
    }
  })

  it('refuses errors, empty answers, non-documents and redirects without a target', () => {
    expect(isWebPageResponse(404, new Headers({ 'content-type': 'text/html' }))).toBe(false)
    expect(isWebPageResponse(204, new Headers({ 'content-type': 'text/html' }))).toBe(false)
    expect(isWebPageResponse(205, new Headers({ 'content-type': 'text/html' }))).toBe(false)
    expect(isWebPageResponse(200, new Headers({ 'content-type': 'application/json' }))).toBe(false)
    expect(isWebPageResponse(200, new Headers({ 'content-type': 'text/plain' }))).toBe(false)
    expect(isWebPageResponse(200, new Headers())).toBe(false)
    expect(isWebPageResponse(302, new Headers())).toBe(false)
    expect(isWebPageResponse(304, new Headers({ location: '/cached' }))).toBe(false)
  })
})

describe('createPortScanner', () => {
  it('runs lsof without a shell and publishes the ports that serve a page', async () => {
    const exec = vi.fn<ExecFileText>(async () => ({
      stdout: 'p100\ncnode\nn*:5173\np200\ncredis-server\nn127.0.0.1:6379\n',
      exitCode: 0
    }))
    const fetch = vi.fn<PortScannerDependencies['fetch']>(async (url) =>
      url.includes(':5173') ? html() : Promise.reject(new TypeError('fetch failed'))
    )
    const { scan } = scanner({ exec, fetch })
    await expect(scan()).resolves.toEqual([
      { host: 'localhost', port: 5173, url: 'http://localhost:5173', processName: 'node', pid: 100 }
    ])
    expect(exec).toHaveBeenCalledWith('lsof', LSOF_ARGS, {
      timeoutMs: 5_000,
      maxOutputBytes: 1024 * 1024
    })
    expect(requestedUrls(fetch)).toEqual([
      'http://localhost:5173',
      'http://localhost:6379',
      'https://localhost:6379'
    ])
  })

  it('sorts by port and lists a port once', async () => {
    const exec = vi.fn<ExecFileText>(async () => ({
      stdout: 'p100\ncnode\nn*:8080\nn[::1]:8080\np200\ncvite\nn127.0.0.1:3000\n',
      exitCode: 1
    }))
    const { scan, fetch } = scanner({ exec })
    const servers = await scan()
    expect(servers.map((server) => server.port)).toEqual([3000, 8080])
    expect(requestedUrls(fetch)).toEqual(['http://localhost:8080', 'http://localhost:3000'])
  })

  it('never probes dbrowser’s own processes or excluded ports', async () => {
    const exec = vi.fn<ExecFileText>(async () => ({
      stdout: [
        'p10',
        'cElectron',
        'n127.0.0.1:9229',
        'p20',
        'cnode',
        'n127.0.0.1:5173',
        'p30',
        'cnode',
        'n*:4000',
        'p31',
        'cnode',
        'n[::1]:4000',
        'p40',
        'cnode',
        'n*:3000'
      ].join('\n'),
      exitCode: 0
    }))
    const { scan, fetch } = scanner({
      exec,
      excludedPids: () => new Set([10, 31]),
      excludedPorts: () => new Set([5173])
    })
    const servers = await scan()
    expect(servers.map((server) => server.port)).toEqual([3000])
    expect(requestedUrls(fetch)).toEqual(['http://localhost:3000'])
  })

  it('falls back to HTTPS and never follows a redirect while probing', async () => {
    const inits: Array<RequestInit | undefined> = []
    const fetch = vi.fn<PortScannerDependencies['fetch']>(async (url, init) => {
      inits.push(init)
      if (url.startsWith('http:')) throw new TypeError('TLS listener')
      return new Response(null, { status: 302, headers: { location: 'https://example.com' } })
    })
    const { scan } = scanner({ fetch })
    const servers = await scan()
    expect(servers).toHaveLength(1)
    expect(servers[0]?.url).toBe('https://localhost:5173')
    expect(inits.map((init) => init?.redirect)).toEqual(['manual', 'manual'])
  })

  it('reads no more of a page than its headers', async () => {
    const cancel = vi.fn(async () => undefined)
    const body = new ReadableStream({ cancel })
    const fetch = vi.fn<PortScannerDependencies['fetch']>(
      async () => new Response(body, { headers: { 'content-type': 'text/html' } })
    )
    const { scan } = scanner({ fetch })
    await expect(scan()).resolves.toHaveLength(1)
    expect(cancel).toHaveBeenCalled()
  })

  it('caches probe results by URL and process until they expire', async () => {
    let responds = true
    const fetch = vi.fn<PortScannerDependencies['fetch']>(async () =>
      responds ? html() : Promise.reject(new TypeError('fetch failed'))
    )
    const { scan, advance } = scanner({ fetch })
    await expect(scan()).resolves.toHaveLength(1)
    await expect(scan()).resolves.toHaveLength(1)
    expect(fetch).toHaveBeenCalledTimes(1)

    responds = false
    advance(WEB_PROBE_CACHE_TTL_MS)
    await expect(scan()).resolves.toHaveLength(0)
    expect(requestedUrls(fetch)).toEqual([
      'http://localhost:5173',
      'http://localhost:5173',
      'https://localhost:5173'
    ])
    // A failed probe is cached too.
    await expect(scan()).resolves.toHaveLength(0)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('probes again when another process holds the port', async () => {
    let pid = 100
    const exec = vi.fn<ExecFileText>(async () => ({
      stdout: `p${pid}\ncnode\nn*:5173\n`,
      exitCode: 0
    }))
    const { scan, fetch } = scanner({ exec })
    await scan()
    pid = 101
    await expect(scan()).resolves.toMatchObject([{ pid: 101 }])
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('gives up on a probe that does not answer in time', async () => {
    const aborted: string[] = []
    const fetch = vi.fn<PortScannerDependencies['fetch']>(
      (url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted.push(url)
            reject(new DOMException('Aborted', 'AbortError'))
          })
        })
    )
    const { scan } = scanner({ fetch, probeTimeoutMs: 5 })
    await expect(scan()).resolves.toEqual([])
    expect(aborted).toEqual(['http://localhost:5173', 'https://localhost:5173'])
  })

  it('resolves no servers when lsof exits 1 because nothing listens', async () => {
    // lsof exits 1 with no output when no file matches its filters.
    const exec = vi.fn<ExecFileText>(async () => ({ stdout: '', exitCode: 1 }))
    const { scan, fetch } = scanner({ exec })
    await expect(scan()).resolves.toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects when lsof times out, overflows its output cap or fails off Linux', async () => {
    const failures = [
      Object.assign(new Error('spawn lsof ETIMEDOUT'), { killed: true, signal: 'SIGTERM' }),
      Object.assign(new RangeError('stdout maxBuffer length exceeded'), {
        code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
      }),
      Object.assign(new Error('spawn lsof EACCES'), { code: 'EACCES' })
    ]
    for (const failure of failures) {
      const exec = vi.fn<ExecFileText>(async () => Promise.reject(failure))
      const { scan, fetch } = scanner({ exec })
      await expect(scan()).rejects.toThrow('Could not list listening ports')
      expect(fetch).not.toHaveBeenCalled()
    }
  })

  it('rejects when lsof exits with a status it never uses for an answer', async () => {
    const exec = vi.fn<ExecFileText>(async () => ({ stdout: '', exitCode: 2 }))
    const { scan } = scanner({ exec })
    await expect(scan()).rejects.toThrow('Could not list listening ports')
  })

  it('keeps spawning lsof after a failure other than a missing command', async () => {
    const exec = vi.fn<ExecFileText>(async () =>
      Promise.reject(Object.assign(new Error('timed out'), { killed: true }))
    )
    const { scan } = scanner({ exec })
    await expect(scan()).rejects.toThrow()
    await expect(scan()).rejects.toThrow()
    expect(exec).toHaveBeenCalledTimes(2)
  })

  it('stops spawning a missing lsof, and rejects when no other source can answer', async () => {
    const exec = vi.fn<ExecFileText>(async () => Promise.reject(enoent()))
    const { scan, fetch } = scanner({ exec })
    await expect(scan()).rejects.toThrow('Could not list listening ports')
    await expect(scan()).rejects.toThrow('Could not list listening ports')
    expect(exec).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects on Linux when neither lsof nor /proc can answer', async () => {
    const exec = vi.fn<ExecFileText>(async () =>
      Promise.reject(Object.assign(new Error('timed out'), { killed: true }))
    )
    const { scan } = scanner({ platform: 'linux', exec })
    await expect(scan()).rejects.toThrow('Could not list listening ports')
  })

  it('falls back to /proc on Linux when lsof fails', async () => {
    const exec = vi.fn<ExecFileText>(async () =>
      Promise.reject(Object.assign(new Error('timed out'), { killed: true }))
    )
    const fs: PortScannerFileSystem = {
      ...NO_PROC,
      readFile: async (path) => (path === '/proc/net/tcp' ? PROC_NET_TCP : Promise.reject(enoent()))
    }
    const fetch = vi.fn<PortScannerDependencies['fetch']>(async (url) =>
      url.includes(':8765') ? html() : Promise.reject(new TypeError('fetch failed'))
    )
    const { scan } = scanner({ platform: 'linux', exec, fetch, fs })
    await expect(scan()).resolves.toMatchObject([{ port: 8765, pid: null }])
    await scan()
    // lsof is not missing, so every scan tries it first.
    expect(exec).toHaveBeenCalledTimes(2)
  })

  it('reads Linux listeners from /proc when lsof is missing', async () => {
    const fdWalks: string[] = []
    const files: Record<string, string> = {
      '/proc/net/tcp': PROC_NET_TCP,
      '/proc/net/tcp6': PROC_NET_TCP6,
      '/proc/4242/comm': 'python3\n'
    }
    const fds: Record<string, Record<string, string>> = {
      '4242': { '0': '/dev/null', '3': 'socket:[5001]' },
      '77': { '5': 'socket:[9999]' }
    }
    const fs: PortScannerFileSystem = {
      readFile: async (path) => files[path] ?? Promise.reject(enoent()),
      readDir: async (path) => {
        if (path === '/proc') return ['self', '77', '4242']
        const pid = /^\/proc\/(\d+)\/fd$/.exec(path)?.[1]
        const entries = pid === undefined ? undefined : fds[pid]
        if (pid === undefined || entries === undefined) throw enoent()
        fdWalks.push(pid)
        return Object.keys(entries)
      },
      readLink: async (path) => {
        const [, pid, fd] = /^\/proc\/(\d+)\/fd\/(\d+)$/.exec(path) ?? []
        const target = pid && fd ? fds[pid]?.[fd] : undefined
        if (target === undefined) throw enoent()
        return target
      }
    }
    const exec = vi.fn<ExecFileText>(async () => Promise.reject(enoent()))
    const fetch = vi.fn<PortScannerDependencies['fetch']>(async (url) =>
      url.includes(':8765') ? html() : Promise.reject(new TypeError('fetch failed'))
    )
    const { scan } = scanner({ platform: 'linux', exec, fetch, fs })
    const first = await scan()
    expect(first).toEqual([
      {
        host: 'localhost',
        port: 8765,
        url: 'http://localhost:8765',
        processName: 'python3',
        pid: 4242
      }
    ])
    await scan()
    expect(exec).toHaveBeenCalledTimes(1)
    // Ports 22 and 3001 have no readable owner, so the second scan walks
    // again; it stops at 77, which holds no listener, once nothing is left.
    expect(fdWalks).toEqual(['77', '4242', '77', '4242'])
    await scan()
    await scan()
    // Unresolved owners are retried a bounded number of times.
    expect(fdWalks).toEqual(['77', '4242', '77', '4242', '77', '4242'])
  })

  it('lists Windows listeners through PowerShell', async () => {
    const exec = vi.fn<ExecFileText>(async () => ({
      stdout: '127.0.0.1|5173|100|node\r\n',
      exitCode: 0
    }))
    const { scan } = scanner({ platform: 'win32', exec })
    await expect(scan()).resolves.toMatchObject([{ port: 5173, pid: 100, processName: 'node' }])
    const [file, args, options] = exec.mock.calls[0] ?? []
    expect(file).toBe('powershell.exe')
    expect(args?.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command'])
    expect(options).toEqual({ timeoutMs: 5_000, maxOutputBytes: 1024 * 1024 })
  })

  it('rejects when PowerShell fails, times out or exits non-zero', async () => {
    const failures: Array<() => ReturnType<ExecFileText>> = [
      () => Promise.reject(Object.assign(new Error('timed out'), { killed: true })),
      () =>
        Promise.reject(Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' })),
      // `-ErrorAction Stop` turns a failed Get-NetTCPConnection into exit 1.
      async () => ({ stdout: '', exitCode: 1 })
    ]
    for (const failure of failures) {
      const exec = vi.fn<ExecFileText>(failure)
      const { scan, fetch } = scanner({ platform: 'win32', exec })
      await expect(scan()).rejects.toThrow('Could not list listening ports')
      expect(fetch).not.toHaveBeenCalled()
    }
  })

  it('shares one scan between overlapping callers', async () => {
    const { scan, exec } = scanner()
    await Promise.all([scan(), scan()])
    expect(exec).toHaveBeenCalledTimes(1)
  })
})

describe('portOfUrl', () => {
  it('reads the port an http(s) URL connects to', () => {
    expect(portOfUrl('http://localhost:5173/')).toBe(5173)
    expect(portOfUrl('http://localhost/')).toBe(80)
    expect(portOfUrl('https://localhost')).toBe(443)
  })

  it('has none for a missing, malformed or non-http URL', () => {
    expect(portOfUrl(undefined)).toBeNull()
    expect(portOfUrl('not a url')).toBeNull()
    expect(portOfUrl('file:///index.html')).toBeNull()
  })
})

describe('execFileText', () => {
  const node = process.execPath

  it('answers the output of a non-zero exit', async () => {
    await expect(
      execFileText(node, ['-e', 'process.stdout.write("p1"); process.exit(1)'], {
        timeoutMs: 5_000,
        maxOutputBytes: 1024
      })
    ).resolves.toEqual({ stdout: 'p1', exitCode: 1 })
  })

  it('rejects output past its size cap', async () => {
    await expect(
      execFileText(node, ['-e', 'process.stdout.write("x".repeat(4096))'], {
        timeoutMs: 5_000,
        maxOutputBytes: 1024
      })
    ).rejects.toThrow()
  })

  it('rejects a missing command with ENOENT', async () => {
    await expect(
      execFileText('dbrowser-missing-command', [], { timeoutMs: 5_000, maxOutputBytes: 1024 })
    ).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
