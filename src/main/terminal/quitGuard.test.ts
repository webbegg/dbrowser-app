import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { createQuitGuard } from './quitGuard'

function quitEvent(): { preventDefault: Mock<() => void> } {
  return { preventDefault: vi.fn<() => void>() }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('createQuitGuard', () => {
  it('cancels the first quit, stops, then quits again', async () => {
    let finishStop: () => void = () => {}
    const stop = vi.fn(() => new Promise<void>((resolve) => (finishStop = resolve)))
    const quit = vi.fn()
    const onWillQuit = createQuitGuard({ stop, quit, timeoutMs: 5_000 })

    const first = quitEvent()
    onWillQuit(first)
    expect(first.preventDefault).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(quit).not.toHaveBeenCalled()

    finishStop()
    await vi.advanceTimersByTimeAsync(0)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('cancels and ignores quits that arrive while stopping', async () => {
    let finishStop: () => void = () => {}
    const stop = vi.fn(() => new Promise<void>((resolve) => (finishStop = resolve)))
    const quit = vi.fn()
    const onWillQuit = createQuitGuard({ stop, quit, timeoutMs: 5_000 })

    onWillQuit(quitEvent())
    const second = quitEvent()
    onWillQuit(second)

    expect(second.preventDefault).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledTimes(1)
    finishStop()
    await vi.advanceTimersByTimeAsync(0)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('lets quits through once stopping finished', async () => {
    const stop = vi.fn(async () => {})
    const quit = vi.fn()
    const onWillQuit = createQuitGuard({ stop, quit, timeoutMs: 5_000 })

    onWillQuit(quitEvent())
    await vi.advanceTimersByTimeAsync(0)
    const again = quitEvent()
    onWillQuit(again)

    expect(again.preventDefault).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('quits anyway when stopping takes longer than the timeout', async () => {
    const stop = vi.fn(() => new Promise<void>(() => {}))
    const quit = vi.fn()
    const onError = vi.fn()
    const onWillQuit = createQuitGuard({ stop, quit, timeoutMs: 5_000, onError })

    onWillQuit(quitEvent())
    await vi.advanceTimersByTimeAsync(4_999)
    expect(quit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(quit).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.any(String) }))
    const late = quitEvent()
    onWillQuit(late)
    expect(late.preventDefault).not.toHaveBeenCalled()
  })

  it('quits when stopping fails, reporting the failure', async () => {
    const failure = new Error('boom')
    const stop = vi.fn(async () => {
      throw failure
    })
    const quit = vi.fn()
    const onError = vi.fn()
    const onWillQuit = createQuitGuard({ stop, quit, timeoutMs: 5_000, onError })

    onWillQuit(quitEvent())
    await vi.advanceTimersByTimeAsync(0)

    expect(onError).toHaveBeenCalledWith(failure)
    expect(quit).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})
