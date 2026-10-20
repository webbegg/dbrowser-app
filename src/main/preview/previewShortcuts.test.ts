import { describe, expect, it } from 'vitest'

import { compileResolvedKeybindingsConfig, DEFAULT_RESOLVED_KEYBINDINGS } from '@shared/keybindings'
import { forwardedShortcutCommand, type GuestInput } from './previewShortcuts'

function input(overrides: Partial<GuestInput>): GuestInput {
  return {
    type: 'keyDown',
    key: 'b',
    code: 'KeyB',
    meta: false,
    control: false,
    shift: false,
    alt: false,
    isAutoRepeat: false,
    isComposing: false,
    ...overrides
  }
}

const mac = { platform: 'darwin', keybindings: DEFAULT_RESOLVED_KEYBINDINGS } as const
const linux = { platform: 'linux', keybindings: DEFAULT_RESOLVED_KEYBINDINGS } as const

describe('forwardedShortcutCommand', () => {
  it('resolves app shortcuts with the platform mod key', () => {
    expect(forwardedShortcutCommand(input({ meta: true }), mac)).toBe('sidebar.toggle')
    expect(forwardedShortcutCommand(input({ control: true }), linux)).toBe('sidebar.toggle')
    expect(forwardedShortcutCommand(input({ control: true }), mac)).toBeNull()
    expect(forwardedShortcutCommand(input({ key: 'k', code: 'KeyK', meta: true }), mac)).toBe(
      'commandPalette.toggle'
    )
    expect(forwardedShortcutCommand(input({ key: ',', code: 'Comma', meta: true }), mac)).toBe(
      'settings.open'
    )
    expect(forwardedShortcutCommand(input({ key: 'j', code: 'KeyJ', meta: true }), mac)).toBe(
      'terminal.toggle'
    )
  })

  it('resolves in a non-terminal context, so terminal-only exclusions do not apply', () => {
    expect(forwardedShortcutCommand(input({ key: 'j', code: 'KeyJ', control: true }), linux)).toBe(
      'terminal.toggle'
    )
    expect(
      forwardedShortcutCommand(input({ key: '[', code: 'BracketLeft', meta: true }), mac)
    ).toBe('navigation.back')
  })

  it('ignores plain typing and chords the app does not bind', () => {
    expect(forwardedShortcutCommand(input({}), mac)).toBeNull()
    expect(forwardedShortcutCommand(input({ key: 'c', code: 'KeyC', meta: true }), mac)).toBeNull()
  })

  it('only forwards key downs that are not part of a composition', () => {
    expect(forwardedShortcutCommand(input({ type: 'keyUp', meta: true }), mac)).toBeNull()
    expect(forwardedShortcutCommand(input({ isComposing: true, meta: true }), mac)).toBeNull()
  })

  it('leaves AltGr characters to the page outside macOS', () => {
    const bindings = compileResolvedKeybindingsConfig([
      { key: 'mod+alt+[', command: 'navigation.back' }
    ])
    const altGr = input({ key: '[', code: 'Digit8', control: true, alt: true })
    expect(forwardedShortcutCommand(altGr, { platform: 'linux', keybindings: bindings })).toBeNull()
    expect(
      forwardedShortcutCommand(input({ key: '[', code: 'BracketLeft', meta: true, alt: true }), {
        platform: 'darwin',
        keybindings: bindings
      })
    ).toBe('navigation.back')
  })

  it('resolves against the given keybindings', () => {
    const bindings = compileResolvedKeybindingsConfig([{ key: 'mod+y', command: 'settings.open' }])
    expect(
      forwardedShortcutCommand(input({ key: 'y', code: 'KeyY', meta: true }), {
        platform: 'darwin',
        keybindings: bindings
      })
    ).toBe('settings.open')
    expect(
      forwardedShortcutCommand(input({ meta: true }), { platform: 'darwin', keybindings: bindings })
    ).toBeNull()
  })
})
