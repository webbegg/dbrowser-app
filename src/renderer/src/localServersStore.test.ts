// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { DiscoveredLocalServer, LocalServersSnapshot } from '@shared/contracts/localServers'
import {
  createLocalServersStore,
  useLocalServers,
  type LocalServersBridge
} from './localServersStore'

function server(port: number): DiscoveredLocalServer {
  return { host: 'localhost', port, url: `http://localhost:${port}`, processName: 'node', pid: 1 }
}

function snapshot(...ports: number[]): LocalServersSnapshot {
  return { servers: ports.map(server), scannedAt: '2026-10-20T10:00:00.000Z' }
}

class FakeBridge implements LocalServersBridge {
  listeners = new Set<(snapshot: LocalServersSnapshot) => void>()
  retainLocalServers = vi.fn<LocalServersBridge['retainLocalServers']>(async () => undefined)
  releaseLocalServers = vi.fn<LocalServersBridge['releaseLocalServers']>(async () => undefined)
  onLocalServers = vi.fn((listener: (snapshot: LocalServersSnapshot) => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  })

  push(value: unknown): void {
    for (const listener of this.listeners) listener(value as LocalServersSnapshot)
  }
}

let bridge: FakeBridge
let store: ReturnType<typeof createLocalServersStore>

beforeEach(() => {
  bridge = new FakeBridge()
  store = createLocalServersStore(() => bridge)
})

const ports = (): number[] => store.getState().servers.map((entry) => entry.port)

describe('createLocalServersStore', () => {
  it('retains discovery in main once, however many parts of the window want it', () => {
    const releaseEmptyState = store.getState().retain()
    const releaseUrlBar = store.getState().retain()
    expect(bridge.retainLocalServers).toHaveBeenCalledTimes(1)
    releaseUrlBar()
    expect(bridge.releaseLocalServers).not.toHaveBeenCalled()
    releaseEmptyState()
    expect(bridge.releaseLocalServers).toHaveBeenCalledTimes(1)
  })

  it('releases once per retain, even when its release runs twice', () => {
    const release = store.getState().retain()
    const other = store.getState().retain()
    release()
    release()
    expect(bridge.releaseLocalServers).not.toHaveBeenCalled()
    other()
    expect(bridge.releaseLocalServers).toHaveBeenCalledTimes(1)
  })

  it('follows the pushed list while retained, ignoring malformed servers', () => {
    store.getState().retain()
    bridge.push(snapshot(5173))
    expect(ports()).toEqual([5173])
    bridge.push({
      servers: [server(3000), { ...server(4000), url: 'file:///etc/passwd' }],
      scannedAt: ''
    })
    expect(ports()).toEqual([3000])
    bridge.push({ servers: 'nope' })
    expect(ports()).toEqual([3000])
  })

  it('subscribes to pushes once', () => {
    store.getState().retain()()
    store.getState().retain()
    expect(bridge.onLocalServers).toHaveBeenCalledTimes(1)
  })

  it('drops the list when nobody wants it, and ignores late pushes', () => {
    const release = store.getState().retain()
    bridge.push(snapshot(5173))
    release()
    expect(ports()).toEqual([])
    bridge.push(snapshot(3000))
    expect(ports()).toEqual([])
  })

  it('logs a refused retain or release instead of throwing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    bridge.retainLocalServers.mockRejectedValueOnce(new Error('no'))
    bridge.releaseLocalServers.mockRejectedValueOnce(new Error('no'))
    store.getState().retain()()
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2))
    warn.mockRestore()
  })

  it('works without the desktop bridge', () => {
    const web = createLocalServersStore(() => undefined)
    expect(() => web.getState().retain()()).not.toThrow()
    expect(web.getState().servers).toEqual([])
  })
})

describe('useLocalServers', () => {
  it('retains discovery only while active, and releases on unmount', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const windowBridge = new FakeBridge()
    ;(window as unknown as { desktopBridge: Partial<LocalServersBridge> }).desktopBridge =
      windowBridge
    const container = document.createElement('div')
    const root = createRoot(container)
    function Probe({ active }: { active: boolean }): React.JSX.Element {
      const servers = useLocalServers(active)
      return createElement('span', null, servers.map((entry) => entry.port).join(','))
    }
    try {
      act(() => root.render(createElement(Probe, { active: false })))
      expect(windowBridge.retainLocalServers).not.toHaveBeenCalled()

      act(() => root.render(createElement(Probe, { active: true })))
      expect(windowBridge.retainLocalServers).toHaveBeenCalledTimes(1)
      act(() => windowBridge.push(snapshot(5173)))
      expect(container.textContent).toBe('5173')

      act(() => root.render(createElement(Probe, { active: false })))
      expect(windowBridge.releaseLocalServers).toHaveBeenCalledTimes(1)
      expect(container.textContent).toBe('')

      act(() => root.render(createElement(Probe, { active: true })))
      act(() => root.unmount())
      expect(windowBridge.releaseLocalServers).toHaveBeenCalledTimes(2)
    } finally {
      delete (window as unknown as { desktopBridge?: unknown }).desktopBridge
    }
  })
})
