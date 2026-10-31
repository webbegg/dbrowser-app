// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ActiveWorkspaceBusyReading } from '@shared/contracts'
import { createActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { BUSY_POLL_MS, useActiveWorkspaceBusy } from './useActiveWorkspaceBusy'

type Store = ReturnType<typeof createActiveWorkspaceStore>

let root: Root
let latest: boolean | undefined
let hidden: boolean

function Harness({ store }: { store: Store }): null {
  const busy = useActiveWorkspaceBusy(store)
  useEffect(() => {
    latest = busy
  })
  return null
}

/** A store over a main process whose active workspace runs `busy`. */
function fakeStore(reading: { busy: ActiveWorkspaceBusyReading['busy'] }): {
  store: Store
  reads: ReturnType<typeof vi.fn<() => Promise<ActiveWorkspaceBusyReading>>>
} {
  const reads = vi.fn(async () => ({ activeProjectId: 'web', busy: reading.busy }))
  const store = createActiveWorkspaceStore(() => ({ getActiveWorkspaceBusy: reads }))
  store.setState({ activeProjectId: 'web', loaded: true })
  return { store, reads }
}

async function render(store: Store): Promise<void> {
  await act(async () => root.render(<Harness store={store} />))
}

async function elapse(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  root = createRoot(document.createElement('div'))
  latest = undefined
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useActiveWorkspaceBusy', () => {
  it('is busy while the active workspace runs busy work, read again while shown', async () => {
    const running = { busy: ['devServer'] as ActiveWorkspaceBusyReading['busy'] }
    const { store, reads } = fakeStore(running)
    await render(store)
    expect(latest).toBe(true)
    expect(reads).toHaveBeenCalledTimes(1)

    running.busy = []
    await elapse(BUSY_POLL_MS)
    expect(reads).toHaveBeenCalledTimes(2)
    expect(latest).toBe(false)
  })

  it('reads nothing while the window is hidden, and reads at once when shown again', async () => {
    const { store, reads } = fakeStore({ busy: [] })
    await render(store)
    expect(reads).toHaveBeenCalledTimes(1)

    hidden = true
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await elapse(BUSY_POLL_MS * 3)
    expect(reads).toHaveBeenCalledTimes(1)

    hidden = false
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await elapse(0)
    expect(reads).toHaveBeenCalledTimes(2)
    await elapse(BUSY_POLL_MS)
    expect(reads).toHaveBeenCalledTimes(3)
  })

  it('reads at once when the window gets focus', async () => {
    const { store, reads } = fakeStore({ busy: [] })
    await render(store)

    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await elapse(0)
    expect(reads).toHaveBeenCalledTimes(2)
  })

  it('reads nothing without an active workspace', async () => {
    const { store, reads } = fakeStore({ busy: ['devServer'] })
    store.setState({ activeProjectId: null })
    await render(store)
    await elapse(BUSY_POLL_MS)
    expect(reads).not.toHaveBeenCalled()
    expect(latest).toBe(false)
  })
})
