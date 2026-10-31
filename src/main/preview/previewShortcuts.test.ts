import { describe, expect, it } from 'vitest'

import { compileResolvedKeybindingsConfig, DEFAULT_RESOLVED_KEYBINDINGS } from '@shared/keybindings'
import {
  forwardedShortcutCommand,
  isPreviewViewMenuShortcut,
  type GuestInput
} from './previewShortcuts'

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
    const k = { key: 'k', code: 'KeyK' } as const
    expect(forwardedShortcutCommand(input({ ...k, meta: true }), mac)).toBe('commandPalette.toggle')
    expect(forwardedShortcutCommand(input({ ...k, control: true }), linux)).toBe(
      'commandPalette.toggle'
    )
    expect(forwardedShortcutCommand(input({ ...k, control: true }), mac)).toBeNull()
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

  it('forwards the browser commands, since a focused guest is the browser', () => {
    expect(forwardedShortcutCommand(input({ key: 'r', code: 'KeyR', meta: true }), mac)).toBe(
      'preview.refresh'
    )
    expect(forwardedShortcutCommand(input({ key: 'r', code: 'KeyR', control: true }), linux)).toBe(
      'preview.refresh'
    )
    expect(forwardedShortcutCommand(input({ key: 'l', code: 'KeyL', meta: true }), mac)).toBe(
      'preview.focusUrl'
    )
    expect(forwardedShortcutCommand(input({ key: '=', code: 'Equal', meta: true }), mac)).toBe(
      'preview.zoomIn'
    )
    expect(forwardedShortcutCommand(input({ key: '-', code: 'Minus', meta: true }), mac)).toBe(
      'preview.zoomOut'
    )
    expect(forwardedShortcutCommand(input({ key: '0', code: 'Digit0', meta: true }), mac)).toBe(
      'preview.resetZoom'
    )
    expect(
      forwardedShortcutCommand(input({ key: 'ˆ', code: 'KeyI', meta: true, alt: true }), mac)
    ).toBe('preview.devtools')
    // Shift+R, Alt+R and plain R stay with the page.
    expect(
      forwardedShortcutCommand(input({ key: 'R', code: 'KeyR', meta: true, shift: true }), mac)
    ).toBeNull()
    expect(forwardedShortcutCommand(input({ key: 'r', code: 'KeyR' }), mac)).toBeNull()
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

describe('isPreviewViewMenuShortcut', () => {
  it.each([
    ['darwin', { meta: true }],
    ['linux', { control: true }],
    ['win32', { control: true }]
  ] as const)('matches the View menu chords on %s', (platform, mod) => {
    const view: Array<Partial<GuestInput>> = [
      { key: 'r', code: 'KeyR' },
      { key: 'R', code: 'KeyR', shift: true },
      { key: '=', code: 'Equal' },
      { key: '+', code: 'Equal', shift: true },
      { key: '-', code: 'Minus' },
      { key: '0', code: 'Digit0' },
      { key: '+', code: 'NumpadAdd' },
      { key: '-', code: 'NumpadSubtract' },
      platform === 'darwin'
        ? { key: 'ˆ', code: 'KeyI', alt: true }
        : { key: 'I', code: 'KeyI', shift: true }
    ]
    for (const chord of view) {
      expect(isPreviewViewMenuShortcut(input({ ...mod, ...chord }), platform)).toBe(true)
    }
    // Editing and window chords keep reaching the menu: copy, paste, quit,
    // close window, minimize, hide.
    for (const key of ['c', 'v', 'x', 'a', 'z', 'q', 'w', 'm', 'h', 'i']) {
      const code = `Key${key.toUpperCase()}`
      expect(isPreviewViewMenuShortcut(input({ ...mod, key, code }), platform)).toBe(false)
    }
    expect(isPreviewViewMenuShortcut(input({ key: 'r', code: 'KeyR' }), platform)).toBe(false)
  })

  it('needs the platform mod key', () => {
    expect(
      isPreviewViewMenuShortcut(input({ key: 'r', code: 'KeyR', control: true }), 'darwin')
    ).toBe(false)
    expect(isPreviewViewMenuShortcut(input({ key: 'r', code: 'KeyR', meta: true }), 'linux')).toBe(
      false
    )
  })
})
