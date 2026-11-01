import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createThrottledPush } from './throttledPush'

interface Batch {
  readonly projectId: string
  readonly reset: boolean
  readonly entries: readonly number[]
  readonly dropped: number
}

describe('createThrottledPush', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function setup(): {
    push: ReturnType<typeof createThrottledPush>
    batches: Batch[]
    pending: Map<string, { entries: number[]; dropped: number }>
  } {
    const batches: Batch[] = []
    const pending = new Map<string, { entries: number[]; dropped: number }>()
    const push = createThrottledPush<Batch>({
      intervalMs: 100,
      take: (projectId, reset) => {
        const queued = pending.get(projectId) ?? { entries: [], dropped: 0 }
        pending.delete(projectId)
        return { projectId, reset, ...queued }
      },
      emit: (batch) => batches.push(batch)
    })
    return { push, batches, pending }
  }

  it('sends at most one batch per project per interval, taken when it is due', () => {
    const { push, batches, pending } = setup()
    pending.set('a', { entries: [1], dropped: 0 })
    push.schedule('a')
    push.schedule('b')
    pending.set('a', { entries: [1, 2], dropped: 3 })
    push.schedule('a')
    vi.advanceTimersByTime(99)
    expect(batches).toEqual([])
    vi.advanceTimersByTime(1)
    expect(batches).toEqual([{ projectId: 'a', reset: false, entries: [1, 2], dropped: 3 }])

    push.schedule('a')
    vi.advanceTimersByTime(100)
    expect(batches).toHaveLength(1)
  })

  it('says the log started over in the next batch, even an empty one', () => {
    const { push, batches } = setup()
    push.restart('a')
    vi.advanceTimersByTime(100)
    push.schedule('a')
    vi.advanceTimersByTime(100)
    expect(batches).toEqual([{ projectId: 'a', reset: true, entries: [], dropped: 0 }])
  })

  it('sends nothing after dispose', () => {
    const { push, batches, pending } = setup()
    pending.set('a', { entries: [1], dropped: 0 })
    push.schedule('a')
    push.restart('b')
    push.dispose()
    vi.advanceTimersByTime(1_000)
    expect(batches).toEqual([])
  })
})
