// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { isCommandPaletteOpen, onOpenCommandPalette, openCommandPalette } from './commandPaletteBus'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('commandPaletteBus', () => {
  it('delivers the open detail to subscribers', () => {
    const listener = vi.fn()
    const unsubscribe = onOpenCommandPalette(listener)

    openCommandPalette({ open: 'add-project' })
    openCommandPalette({ query: 'settings' })

    expect(listener).toHaveBeenNthCalledWith(1, { open: 'add-project' })
    expect(listener).toHaveBeenNthCalledWith(2, { query: 'settings' })
    unsubscribe()
  })

  it('passes an empty detail when opened without arguments', () => {
    const listener = vi.fn()
    const unsubscribe = onOpenCommandPalette(listener)

    openCommandPalette()

    expect(listener).toHaveBeenCalledWith({})
    unsubscribe()
  })

  it('stops delivering after unsubscribe', () => {
    const listener = vi.fn()
    onOpenCommandPalette(listener)()

    openCommandPalette()

    expect(listener).not.toHaveBeenCalled()
  })

  it('uses a dbrowser event name on window', () => {
    const listener = vi.fn()
    window.addEventListener('dbrowser:open-command-palette', listener)

    openCommandPalette()

    expect(listener).toHaveBeenCalledTimes(1)
    window.removeEventListener('dbrowser:open-command-palette', listener)
  })

  it('reports whether a palette is mounted', () => {
    expect(isCommandPaletteOpen()).toBe(false)
    const popup = document.createElement('div')
    popup.dataset.commandPalette = 'true'
    document.body.append(popup)
    expect(isCommandPaletteOpen()).toBe(true)
  })
})
