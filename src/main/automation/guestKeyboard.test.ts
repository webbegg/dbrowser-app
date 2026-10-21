import { describe, expect, it, vi } from 'vitest'

import {
  GUEST_INPUT_SETTLE_TIMEOUT_MS,
  createGuestInputSettler,
  dispatchGuestKeyboard,
  isGuestKeyboardMethod,
  translateDispatchKeyEvent,
  type GuestKeyboardTarget
} from './guestKeyboard'

describe('isGuestKeyboardMethod', () => {
  it('matches the keyboard input commands', () => {
    expect(isGuestKeyboardMethod('Input.insertText')).toBe(true)
    expect(isGuestKeyboardMethod('Input.dispatchKeyEvent')).toBe(true)
    expect(isGuestKeyboardMethod('Input.imeSetComposition')).toBe(true)
    expect(isGuestKeyboardMethod('Input.dispatchMouseEvent')).toBe(false)
    expect(isGuestKeyboardMethod('Runtime.evaluate')).toBe(false)
  })
})

describe('translateDispatchKeyEvent', () => {
  it('types a printable key as a key down and a char', () => {
    expect(
      translateDispatchKeyEvent({
        type: 'keyDown',
        key: 'a',
        code: 'KeyA',
        text: 'a',
        modifiers: 0
      })
    ).toEqual({
      events: [
        { type: 'rawKeyDown', keyCode: 'a', modifiers: [] },
        { type: 'char', keyCode: 'a', modifiers: [] }
      ],
      commands: []
    })
  })

  it('maps named keys and modifiers', () => {
    expect(
      translateDispatchKeyEvent({ type: 'rawKeyDown', key: 'ArrowDown', modifiers: 8 })
    ).toEqual({
      events: [{ type: 'rawKeyDown', keyCode: 'Down', modifiers: ['shift'] }],
      commands: []
    })
    expect(
      translateDispatchKeyEvent({ type: 'keyUp', key: 'Escape', modifiers: 1 | 2 | 4 })
    ).toEqual({
      events: [{ type: 'keyUp', keyCode: 'Escape', modifiers: ['alt', 'control', 'meta'] }],
      commands: []
    })
    expect(translateDispatchKeyEvent({ type: 'keyDown', key: ' ', text: ' ' })).toMatchObject({
      events: [
        { type: 'rawKeyDown', keyCode: 'Space' },
        { type: 'char', keyCode: ' ' }
      ]
    })
  })

  it('sends Enter with its carriage return', () => {
    expect(translateDispatchKeyEvent({ type: 'keyDown', key: 'Enter', text: '\r' })).toEqual({
      events: [
        { type: 'rawKeyDown', keyCode: 'Enter', modifiers: [] },
        { type: 'char', keyCode: '\r', modifiers: [] }
      ],
      commands: []
    })
  })

  it('runs editing commands instead of inserting text', () => {
    expect(
      translateDispatchKeyEvent({
        type: 'keyDown',
        key: 'a',
        text: 'a',
        modifiers: 4,
        commands: ['selectAll']
      })
    ).toEqual({
      events: [{ type: 'rawKeyDown', keyCode: 'a', modifiers: ['meta'] }],
      commands: ['selectAll']
    })
  })

  it('marks keypad and auto-repeat keys', () => {
    expect(
      translateDispatchKeyEvent({
        type: 'rawKeyDown',
        key: 'Home',
        isKeypad: true,
        autoRepeat: true
      })
    ).toEqual({
      events: [{ type: 'rawKeyDown', keyCode: 'Home', modifiers: ['iskeypad', 'isautorepeat'] }],
      commands: []
    })
  })

  it('refuses unknown types and keys', () => {
    expect(translateDispatchKeyEvent({ type: 'press', key: 'a' })).toHaveProperty('error')
    expect(translateDispatchKeyEvent({ type: 'keyDown', key: 'AudioVolumeUp' })).toHaveProperty(
      'error'
    )
    expect(translateDispatchKeyEvent({ type: 'keyDown' })).toHaveProperty('error')
  })
})

function fakeTarget(): GuestKeyboardTarget & {
  readonly calls: unknown[]
} {
  const calls: unknown[] = []
  return {
    calls,
    insertText: vi.fn(async (text: string) => {
      calls.push(['insertText', text])
    }),
    sendInputEvent: vi.fn((event) => {
      calls.push(['sendInputEvent', event])
    }),
    selectAll: () => calls.push(['selectAll']),
    copy: () => calls.push(['copy']),
    cut: () => calls.push(['cut']),
    paste: () => calls.push(['paste']),
    undo: () => calls.push(['undo']),
    redo: () => calls.push(['redo'])
  }
}

const settled = { settle: async (): Promise<void> => undefined }

describe('dispatchGuestKeyboard', () => {
  it('inserts text into the guest itself', async () => {
    const target = fakeTarget()
    await expect(
      dispatchGuestKeyboard(target, 'Input.insertText', { text: 'Ada' }, settled)
    ).resolves.toEqual({})
    expect(target.calls).toEqual([['insertText', 'Ada']])
  })

  it('sends key events and editing commands to the guest', async () => {
    const target = fakeTarget()
    await dispatchGuestKeyboard(
      target,
      'Input.dispatchKeyEvent',
      {
        type: 'keyDown',
        key: 'a',
        text: 'a',
        modifiers: 4,
        commands: ['selectAll', 'moveToEndOfLine']
      },
      settled
    )
    expect(target.calls).toEqual([
      ['sendInputEvent', { type: 'rawKeyDown', keyCode: 'a', modifiers: ['meta'] }],
      ['selectAll']
    ])
  })

  it('rejects what it cannot deliver', async () => {
    const target = fakeTarget()
    await expect(
      dispatchGuestKeyboard(
        target,
        'Input.dispatchKeyEvent',
        { type: 'keyDown', key: 'Hyper' },
        settled
      )
    ).rejects.toThrow(/Hyper/)
    await expect(
      dispatchGuestKeyboard(target, 'Input.insertText', { text: 42 }, settled)
    ).rejects.toThrow()
    await expect(
      dispatchGuestKeyboard(target, 'Input.imeSetComposition', { text: 'x' }, settled)
    ).rejects.toThrow(/not supported/)
    expect(target.calls).toEqual([])
  })

  it('answers only after the guest settled the input it was sent', async () => {
    const target = fakeTarget()
    let release: () => void = () => undefined
    const settle = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          target.calls.push(['settle'])
          release = resolve
        })
    )
    let answered = false
    const dispatched = dispatchGuestKeyboard(
      target,
      'Input.dispatchKeyEvent',
      { type: 'keyDown', key: 'a', text: 'a' },
      { settle }
    ).then(() => {
      answered = true
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(target.calls.map((call) => (call as unknown[])[0])).toEqual([
      'sendInputEvent',
      'sendInputEvent',
      'settle'
    ])
    expect(answered).toBe(false)
    release()
    await dispatched
    expect(answered).toBe(true)
  })
})

describe('createGuestInputSettler', () => {
  const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

  it('waits for a round trip the guest answers', async () => {
    let release: () => void = () => undefined
    const roundTrip = vi.fn(() => new Promise<void>((resolve) => (release = resolve)))
    const settle = createGuestInputSettler(roundTrip)
    let settled = false
    const waiting = settle().then(() => (settled = true))
    await tick()
    expect(settled).toBe(false)
    release()
    await waiting
    expect(roundTrip).toHaveBeenCalledTimes(1)
  })

  it('stops waiting after one timeout until the stalled round trip comes back', async () => {
    vi.useFakeTimers()
    try {
      const releases: Array<() => void> = []
      const roundTrip = vi.fn(() => new Promise<void>((resolve) => releases.push(resolve)))
      const settle = createGuestInputSettler(roundTrip)

      let first = false
      const waiting = settle().then(() => (first = true))
      await vi.advanceTimersByTimeAsync(GUEST_INPUT_SETTLE_TIMEOUT_MS - 1)
      expect(first).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await waiting

      // The guest is hung: later keys answer at once and start no new round trip.
      await settle()
      await settle()
      expect(roundTrip).toHaveBeenCalledTimes(1)

      // The stalled round trip comes back: the next key waits again.
      releases[0]?.()
      await vi.advanceTimersByTimeAsync(0)
      let next = false
      const again = settle().then(() => (next = true))
      await vi.advanceTimersByTimeAsync(0)
      expect(roundTrip).toHaveBeenCalledTimes(2)
      expect(next).toBe(false)
      releases[1]?.()
      await again
    } finally {
      vi.useRealTimers()
    }
  })

  it('never rejects, and a failed round trip does not stall the next one', async () => {
    const roundTrip = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('Execution context was destroyed.'))
      .mockResolvedValue(undefined)
    const settle = createGuestInputSettler(roundTrip)
    await expect(settle()).resolves.toBeUndefined()
    await expect(settle()).resolves.toBeUndefined()
    expect(roundTrip).toHaveBeenCalledTimes(2)
  })
})
