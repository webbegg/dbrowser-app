// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * App shortcuts pressed inside a focused preview guest. Keystrokes in a
 * `<webview>` never reach the host window's `keydown`, so the guest's
 * `before-input-event` asks this matcher which app command (if any) a key
 * down resolves to; the preview service then swallows the key and pushes the
 * command to the renderer, which dispatches it like its own shortcut.
 *
 * The chord is resolved in main, against the same keybindings the renderer
 * uses, in the context a focused guest is in (`previewFocus`, never
 * `terminalFocus`), so the renderer only ever receives a known command.
 *
 * Upstream: the guest `before-input-event` forwarding in t3code
 * (`apps/desktop/src/preview/Manager.ts`).
 */
import {
  resolveShortcutCommand,
  type KeybindingCommand,
  type ResolvedKeybindingsConfig
} from '@shared/keybindings'

/** The fields of Electron's `Input` the matcher reads. */
export interface GuestInput {
  readonly type: string
  readonly key: string
  readonly code: string
  readonly meta: boolean
  readonly control: boolean
  readonly shift: boolean
  readonly alt: boolean
  readonly isAutoRepeat: boolean
  readonly isComposing?: boolean
}

export interface ForwardedShortcutOptions {
  /** `process.platform`; decides whether `mod` is Command or Control. */
  readonly platform: string
  readonly keybindings: ResolvedKeybindingsConfig
}

/** The keybindings matcher reads the platform the way `navigator.platform` names it. */
function shortcutPlatform(platform: string): string {
  return platform === 'darwin' ? 'MacIntel' : platform
}

/**
 * The app command a guest key down resolves to, or `null` when the key
 * belongs to the page. Outside macOS, Control+Alt with a symbol is AltGr
 * typing a character, which the page must get.
 */
export function forwardedShortcutCommand(
  input: GuestInput,
  options: ForwardedShortcutOptions
): KeybindingCommand | null {
  if (input.type !== 'keyDown' || input.isComposing === true) return null
  if (
    options.platform !== 'darwin' &&
    input.control &&
    input.alt &&
    /^(?:[^a-zA-Z0-9]|Dead)$/u.test(input.key)
  ) {
    return null
  }
  return resolveShortcutCommand(
    {
      type: 'keydown',
      key: input.key,
      code: input.code,
      repeat: input.isAutoRepeat,
      metaKey: input.meta,
      ctrlKey: input.control,
      shiftKey: input.shift,
      altKey: input.alt
    },
    options.keybindings,
    {
      platform: shortcutPlatform(options.platform),
      context: { previewFocus: true, previewOpen: true, terminalFocus: false, editableFocus: false }
    }
  )
}

/**
 * Whether a guest key down is a native editing chord (select all, copy, cut,
 * paste, paste and match style, undo, redo). Guests ignore the application
 * menu so its Reload, zoom and DevTools accelerators never act on the app
 * while a page has the keyboard; only these chords may still reach the
 * menu's editing roles, which perform them on macOS.
 *
 * Upstream: `isPreviewEditingShortcut` of t3code
 * (`apps/desktop/src/preview/Manager.ts`).
 */
export function isPreviewEditingShortcut(input: GuestInput, platform: string): boolean {
  const isMac = platform === 'darwin'
  if (isMac ? !input.meta || input.control : !input.control || input.meta) return false

  const key = input.key.toLowerCase()
  // Option changes the DOM key for macOS Paste and Match Style (for example, to ◊).
  if (isMac && input.alt && input.shift && input.code === 'KeyV') return true
  if (key === 'v' && input.shift) return input.alt === isMac
  if (input.alt) return false
  if (key === 'z') return !input.shift || platform !== 'win32'
  if (input.shift) return false
  return (
    key === 'a' ||
    key === 'c' ||
    key === 'v' ||
    key === 'x' ||
    (key === 'y' && platform === 'win32')
  )
}
