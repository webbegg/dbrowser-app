import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

import {
  hostKeyDecision,
  watchHostWindowShortcuts,
  type HostInput,
  type HostWindowContents
} from './hostWindowShortcuts'

function input(overrides: Partial<HostInput>): HostInput {
  return {
    type: 'keyDown',
    key: 'r',
    code: 'KeyR',
    meta: true,
    control: false,
    shift: false,
    alt: false,
    ...overrides
  }
}

describe('hostKeyDecision', () => {
  it('keeps reload and the DevTools chords away from the menu in packaged builds only', () => {
    const packaged = { dev: false }
    const dev = { dev: true }
    expect(hostKeyDecision(input({}), packaged)).toBe('ignoreMenu')
    expect(hostKeyDecision(input({ meta: false, control: true }), packaged)).toBe('ignoreMenu')
    expect(hostKeyDecision(input({}), dev)).toBe('default')
    const devTools = input({ key: 'ˆ', code: 'KeyI', alt: true })
    expect(hostKeyDecision(devTools, packaged)).toBe('ignoreMenu')
    expect(hostKeyDecision(devTools, dev)).toBe('default')
    expect(
      hostKeyDecision(
        input({ key: 'I', code: 'KeyI', meta: false, control: true, shift: true }),
        packaged
      )
    ).toBe('ignoreMenu')
  })

  it('keeps the zoom-out chords away from the menu in every build', () => {
    for (const dev of [true, false]) {
      expect(hostKeyDecision(input({ key: '-', code: 'Minus' }), { dev })).toBe('ignoreMenu')
      expect(hostKeyDecision(input({ key: '+', code: 'Equal', shift: true }), { dev })).toBe(
        'ignoreMenu'
      )
      expect(hostKeyDecision(input({ key: '=', code: 'Equal' }), { dev })).toBe('default')
    }
  })

  it('toggles DevTools with F12 in development', () => {
    const f12 = input({ key: 'F12', code: 'F12', meta: false })
    expect(hostKeyDecision(f12, { dev: true })).toBe('toggleDevTools')
    expect(hostKeyDecision(f12, { dev: false })).toBe('default')
  })

  it('only decides key downs', () => {
    expect(hostKeyDecision(input({ type: 'keyUp' }), { dev: false })).toBe('none')
  })
})

class FakeHost extends EventEmitter {
  ignoreMenuShortcuts = false
  devToolsOpened = false
  readonly openDevTools = vi.fn(() => {
    this.devToolsOpened = true
  })
  readonly closeDevTools = vi.fn(() => {
    this.devToolsOpened = false
  })
  setIgnoreMenuShortcuts(ignore: boolean): void {
    this.ignoreMenuShortcuts = ignore
  }
  isDevToolsOpened(): boolean {
    return this.devToolsOpened
  }
}

describe('watchHostWindowShortcuts', () => {
  it('lets the page see every key while the menu ignores the guarded ones', () => {
    const host = new FakeHost()
    watchHostWindowShortcuts(host as unknown as HostWindowContents, { dev: false })
    const event = { preventDefault: vi.fn() }

    host.emit('before-input-event', event, input({}))
    expect(host.ignoreMenuShortcuts).toBe(true)
    host.emit('before-input-event', event, input({ type: 'keyUp' }))
    expect(host.ignoreMenuShortcuts).toBe(true)
    host.emit('before-input-event', event, input({ key: 'k', code: 'KeyK' }))
    expect(host.ignoreMenuShortcuts).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('toggles the window DevTools with F12 in development', () => {
    const host = new FakeHost()
    watchHostWindowShortcuts(host as unknown as HostWindowContents, { dev: true })
    const f12 = input({ key: 'F12', code: 'F12', meta: false })
    host.emit('before-input-event', { preventDefault: vi.fn() }, f12)
    expect(host.openDevTools).toHaveBeenCalledWith({ mode: 'undocked' })
    host.emit('before-input-event', { preventDefault: vi.fn() }, f12)
    expect(host.closeDevTools).toHaveBeenCalledTimes(1)
  })
})
