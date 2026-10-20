import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DiscoveredLocalServer, LocalServersSnapshot } from '@shared/contracts/localServers'
import {
  createLocalServerDiscovery,
  LOCAL_SERVER_POLL_INTERVAL_MS,
  type LocalServerDiscovery
} from './localServerDiscovery'
import { createPortScanner, type ExecFileText } from './portScanner'

function server(port: number): DiscoveredLocalServer {
  return { host: 'localhost', port, url: `http://localhost:${port}`, processName: 'node', pid: 1 }
}

const NOW = new Date('2026-10-20T10:00:00.000Z')

let results: DiscoveredLocalServer[][]
let scan: ReturnType<typeof vi.fn<() => Promise<DiscoveredLocalServer[]>>>

beforeEach(() => {
  vi.useFakeTimers()
  results = []
  scan = vi.fn(async () => results.shift() ?? [])
})

afterEach(() => {
  vi.useRealTimers()
})

function discovery(onError = vi.fn()): LocalServerDiscovery {
  return createLocalServerDiscovery({ scan, now: () => NOW, onError })
}

function recorder(): {
  deliver: (snapshot: LocalServersSnapshot) => void
  ports: () => number[][]
} {
  const snapshots: LocalServersSnapshot[] = []
  return {
    deliver: (snapshot) => snapshots.push(snapshot),
    ports: () => snapshots.map((snapshot) => snapshot.servers.map((entry) => entry.port))
  }
}

describe('createLocalServerDiscovery', () => {
  it('does no work while nobody retains it', async () => {
    discovery()
    await vi.advanceTimersByTimeAsync(LOCAL_SERVER_POLL_INTERVAL_MS * 5)
    expect(scan).not.toHaveBeenCalled()
  })

  it('scans at once on the first retain, then polls and pushes changes only', async () => {
    results = [[server(5173)], [server(5173)], [server(3000), server(5173)]]
    const service = discovery()
    const first = recorder()
    service.retain(1, first.deliver)
    await vi.advanceTimersByTimeAsync(0)
    expect(scan).toHaveBeenCalledTimes(1)
    expect(first.ports()).toEqual([[5173]])

    await vi.advanceTimersByTimeAsync(LOCAL_SERVER_POLL_INTERVAL_MS)
    expect(scan).toHaveBeenCalledTimes(2)
    expect(first.ports()).toEqual([[5173]])

    await vi.advanceTimersByTimeAsync(LOCAL_SERVER_POLL_INTERVAL_MS)
    expect(first.ports()).toEqual([[5173], [3000, 5173]])
  })

  it('stamps each snapshot with its scan time', async () => {
    results = [[server(5173)]]
    const service = discovery()
    const deliver = vi.fn()
    service.retain(1, deliver)
    await vi.advanceTimersByTimeAsync(0)
    expect(deliver).toHaveBeenCalledWith({
      servers: [server(5173)],
      scannedAt: NOW.toISOString()
    })
  })

  it('gives a later subscriber the current list without scanning again', async () => {
    results = [[server(5173)]]
    const service = discovery()
    service.retain(1, recorder().deliver)
    await vi.advanceTimersByTimeAsync(0)
    const second = recorder()
    service.retain(2, second.deliver)
    expect(second.ports()).toEqual([[5173]])
    expect(scan).toHaveBeenCalledTimes(1)
  })

  it('stops polling once every retain is released', async () => {
    const service = discovery()
    service.retain(1, recorder().deliver)
    service.retain(1, recorder().deliver)
    await vi.advanceTimersByTimeAsync(0)
    service.release(1)
    await vi.advanceTimersByTimeAsync(LOCAL_SERVER_POLL_INTERVAL_MS)
    expect(scan).toHaveBeenCalledTimes(2)
    service.release(1)
    await vi.advanceTimersByTimeAsync(LOCAL_SERVER_POLL_INTERVAL_MS * 3)
    expect(scan).toHaveBeenCalledTimes(2)
  })

  it('forgets every retain of a subscriber that went away', async () => {
    const service = discovery()
    const gone = recorder()
    service.retain(1, gone.deliver)
    service.retain(1, gone.deliver)
    await vi.advanceTimersByTimeAsync(0)
    service.drop(1)
    results = [[server(4000)]]
    await vi.advanceTimersByTimeAsync(LOCAL_SERVER_POLL_INTERVAL_MS * 3)
    expect(scan).toHaveBeenCalledTimes(1)
    expect(gone.ports()).toEqual([[]])
  })

  it('ignores a release without a retain', async () => {
    const service = discovery()
    service.release(9)
    const subscriber = recorder()
    service.retain(1, subscriber.deliver)
    service.release(9)
    await vi.advanceTimersByTimeAsync(LOCAL_SERVER_POLL_INTERVAL_MS)
    expect(scan).toHaveBeenCalledTimes(2)
  })

  it('scans afresh after an idle period instead of serving the old list', async () => {
    results = [[server(5173)], [server(3000)]]
    const service = discovery()
    service.retain(1, recorder().deliver)
    await vi.advanceTimersByTimeAsync(0)
    service.release(1)
    const later = recorder()
    service.retain(2, later.deliver)
    expect(later.ports()).toEqual([])
    await vi.advanceTimersByTimeAsync(0)
    expect(later.ports()).toEqual([[3000]])
  })

  it('never serves a scan started before the last release to a new retained period', async () => {
    let finishFirst: (servers: DiscoveredLocalServer[]) => void = () => undefined
    scan.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirst = resolve
        })
    )
    results = [[server(3000)]]
    const service = discovery()
    const earlier = recorder()
    service.retain(1, earlier.deliver)
    await vi.advanceTimersByTimeAsync(0)
    service.release(1)
    const later = recorder()
    service.retain(2, later.deliver)
    await vi.advanceTimersByTimeAsync(0)
    expect(scan).toHaveBeenCalledTimes(1)

    finishFirst([server(5173)])
    await vi.advanceTimersByTimeAsync(0)
    expect(scan).toHaveBeenCalledTimes(2)
    expect(earlier.ports()).toEqual([])
    expect(later.ports()).toEqual([[3000]])
  })

  it('keeps polling after a failed scan', async () => {
    const onError = vi.fn()
    scan.mockRejectedValueOnce(new Error('boom'))
    results = [[server(5173)]]
    const service = discovery(onError)
    const subscriber = recorder()
    service.retain(1, subscriber.deliver)
    await vi.advanceTimersByTimeAsync(0)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(subscriber.ports()).toEqual([])
    await vi.advanceTimersByTimeAsync(LOCAL_SERVER_POLL_INTERVAL_MS)
    expect(subscriber.ports()).toEqual([[5173]])
  })

  it('keeps the last list when the real scanner cannot list listeners for a while', async () => {
    const listed = { stdout: 'p100\ncnode\nn127.0.0.1:5173\n', exitCode: 0 }
    const exec = vi
      .fn<ExecFileText>()
      .mockResolvedValueOnce(listed)
      .mockRejectedValueOnce(Object.assign(new Error('lsof timed out'), { killed: true }))
      .mockResolvedValue(listed)
    const portScanner = createPortScanner({
      platform: 'darwin',
      exec,
      fs: {
        readFile: () => Promise.reject(new Error('no /proc')),
        readDir: () => Promise.reject(new Error('no /proc')),
        readLink: () => Promise.reject(new Error('no /proc'))
      },
      fetch: async () => new Response('hello', { headers: { 'content-type': 'text/html' } }),
      now: () => 0,
      excludedPids: () => new Set(),
      excludedPorts: () => new Set()
    })
    const onError = vi.fn()
    const service = createLocalServerDiscovery({
      scan: portScanner.scan,
      now: () => NOW,
      onError
    })
    const subscriber = recorder()
    service.retain(1, subscriber.deliver)
    await vi.advanceTimersByTimeAsync(0)
    expect(subscriber.ports()).toEqual([[5173]])

    await vi.advanceTimersByTimeAsync(LOCAL_SERVER_POLL_INTERVAL_MS)
    expect(exec).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(subscriber.ports()).toEqual([[5173]])

    await vi.advanceTimersByTimeAsync(LOCAL_SERVER_POLL_INTERVAL_MS)
    expect(exec).toHaveBeenCalledTimes(3)
    expect(subscriber.ports()).toEqual([[5173]])
  })

  it('keeps delivering to the others when one subscriber throws', async () => {
    results = [[server(5173)]]
    const service = discovery()
    service.retain(1, () => {
      throw new Error('destroyed')
    })
    const healthy = recorder()
    service.retain(2, healthy.deliver)
    await vi.advanceTimersByTimeAsync(0)
    expect(healthy.ports()).toEqual([[5173]])
  })

  it('stops for good once disposed', async () => {
    const service = discovery()
    service.retain(1, recorder().deliver)
    await vi.advanceTimersByTimeAsync(0)
    service.dispose()
    service.retain(2, recorder().deliver)
    await vi.advanceTimersByTimeAsync(LOCAL_SERVER_POLL_INTERVAL_MS * 3)
    expect(scan).toHaveBeenCalledTimes(1)
  })
})
