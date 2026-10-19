import { describe, expect, it } from 'vitest'

import { isTerminalToggleShortcut, terminalToggleShortcutLabel } from './terminalShortcut'

function key(overrides: Partial<KeyboardEventInit> & { key: string }): {
  key: string
  code: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
} {
  return {
    code: `Key${overrides.key.toUpperCase()}`,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...overrides
  } as never
}

describe('isTerminalToggleShortcut', () => {
  it('is Cmd+J on macOS', () => {
    expect(isTerminalToggleShortcut(key({ key: 'j', metaKey: true }), 'MacIntel')).toBe(true)
    expect(isTerminalToggleShortcut(key({ key: 'j', ctrlKey: true }), 'MacIntel')).toBe(false)
  })

  it('is Ctrl+J elsewhere', () => {
    expect(isTerminalToggleShortcut(key({ key: 'j', ctrlKey: true }), 'Win32')).toBe(true)
    expect(isTerminalToggleShortcut(key({ key: 'j', metaKey: true }), 'Linux x86_64')).toBe(false)
  })

  it('ignores other chords', () => {
    expect(
      isTerminalToggleShortcut(key({ key: 'j', metaKey: true, shiftKey: true }), 'MacIntel')
    ).toBe(false)
    expect(isTerminalToggleShortcut(key({ key: 'k', metaKey: true }), 'MacIntel')).toBe(false)
  })
})

describe('terminalToggleShortcutLabel', () => {
  it('formats the chord for the platform', () => {
    expect(terminalToggleShortcutLabel('MacIntel')).toBe('⌘J')
    expect(terminalToggleShortcutLabel('Win32')).toBe('Ctrl+J')
  })
})
