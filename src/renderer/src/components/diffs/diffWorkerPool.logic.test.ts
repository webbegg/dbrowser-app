import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createDiffWorkerPoolRegistry, diffWorkerPoolSize } from './diffWorkerPool.logic'

describe('diffWorkerPoolSize', () => {
  it('uses half the cores, at least two and at most six', () => {
    expect(diffWorkerPoolSize(1)).toBe(2)
    expect(diffWorkerPoolSize(4)).toBe(2)
    expect(diffWorkerPoolSize(8)).toBe(4)
    expect(diffWorkerPoolSize(32)).toBe(6)
  })

  it('assumes four cores when the count is unknown', () => {
    expect(diffWorkerPoolSize(undefined)).toBe(2)
    expect(diffWorkerPoolSize(0)).toBe(2)
  })
})

describe('createDiffWorkerPoolRegistry', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function setup(): {
    registry: ReturnType<
      typeof createDiffWorkerPoolRegistry<{ theme: string; terminate: () => void }, string>
    >
    create: ReturnType<typeof vi.fn>
    terminated: () => number
  } {
    let terminated = 0
    const create = vi.fn((theme: string) => ({ theme, terminate: () => (terminated += 1) }))
    const registry = createDiffWorkerPoolRegistry({ create, idleMs: 30_000 })
    return { registry, create, terminated: () => terminated }
  }

  it('creates one pool for every viewer and shares it', () => {
    const { registry, create } = setup()
    const first = registry.acquire('dark')
    const second = registry.acquire('light')
    expect(first).toBe(second)
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith('dark')
    expect(registry.current()).toBe(first)
  })

  it('terminates the pool once the last viewer has been gone for the idle time', () => {
    const { registry, terminated } = setup()
    registry.acquire('dark')
    registry.acquire('dark')
    registry.release()
    vi.advanceTimersByTime(60_000)
    expect(terminated()).toBe(0)
    registry.release()
    vi.advanceTimersByTime(29_999)
    expect(terminated()).toBe(0)
    vi.advanceTimersByTime(1)
    expect(terminated()).toBe(1)
    expect(registry.current()).toBeUndefined()
  })

  it('keeps the pool when a viewer comes back within the idle time', () => {
    const { registry, create, terminated } = setup()
    const pool = registry.acquire('dark')
    registry.release()
    vi.advanceTimersByTime(10_000)
    expect(registry.acquire('dark')).toBe(pool)
    vi.advanceTimersByTime(60_000)
    expect(terminated()).toBe(0)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('creates a fresh pool after a teardown', () => {
    const { registry, create } = setup()
    const pool = registry.acquire('dark')
    registry.release()
    vi.advanceTimersByTime(30_000)
    expect(registry.acquire('dark')).not.toBe(pool)
    expect(create).toHaveBeenCalledTimes(2)
  })
})
