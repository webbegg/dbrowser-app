import { describe, expect, it } from 'vitest'

import { compileResolvedKeybindingsConfig, DEFAULT_RESOLVED_KEYBINDINGS } from '@shared/keybindings'
import {
  forwardedShortcutCommand,
  isPreviewEditingShortcut,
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

// Ported from t3code's `isPreviewEditingShortcut` tests (`apps/desktop/src/preview/Manager.test.ts`).
describe('isPreviewEditingShortcut', () => {
  const editing = (
    platform: string,
    key: string,
    overrides: Partial<GuestInput> = {}
  ): GuestInput =>
    input({
      key,
      code: '',
      meta: platform === 'darwin',
      control: platform !== 'darwin',
      ...overrides
    })

  it.each(['darwin', 'linux', 'win32'] as const)(
    'allows native editing chords on %s without allowing host shortcuts',
    (platform) => {
      for (const key of ['a', 'c', 'v', 'x', 'z', 'V']) {
        expect(isPreviewEditingShortcut(editing(platform, key), platform)).toBe(true)
      }
      const redo =
        platform === 'win32' ? editing(platform, 'y') : editing(platform, 'z', { shift: true })
      expect(isPreviewEditingShortcut(redo, platform)).toBe(true)
      expect(
        isPreviewEditingShortcut(
          editing(platform, 'v', { shift: true, alt: platform === 'darwin' }),
          platform
        )
      ).toBe(true)

      for (const key of ['k', ',', 'w', 'j', 'q', '+', '=', '-', '0', 'r', 'F12']) {
        expect(isPreviewEditingShortcut(editing(platform, key), platform)).toBe(false)
      }
      for (const modifiers of [
        { meta: false, control: false },
        { meta: true, control: true },
        { meta: platform !== 'darwin', control: platform === 'darwin' },
        { alt: true },
        { shift: true, alt: platform !== 'darwin' }
      ]) {
        expect(isPreviewEditingShortcut(editing(platform, 'v', modifiers), platform)).toBe(false)
      }
      expect(isPreviewEditingShortcut(editing(platform, 'a', { shift: true }), platform)).toBe(
        false
      )
    }
  )

  it('recognizes macOS Paste and Match Style when Option changes the key to a symbol', () => {
    const pasteAndMatchStyle = editing('darwin', '◊', { code: 'KeyV', alt: true, shift: true })
    expect(isPreviewEditingShortcut(pasteAndMatchStyle, 'darwin')).toBe(true)
    for (const modifiers of [
      { code: 'KeyC' },
      { alt: false },
      { shift: false },
      { control: true }
    ]) {
      expect(isPreviewEditingShortcut({ ...pasteAndMatchStyle, ...modifiers }, 'darwin')).toBe(
        false
      )
    }
  })
})
