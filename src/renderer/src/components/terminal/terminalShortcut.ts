/**
 * The terminal drawer toggle: Cmd+J on macOS, Ctrl+J elsewhere. It is matched
 * with the shared keybinding helpers but kept here, outside the default
 * keybinding list, until a `terminal.toggle` command joins that registry.
 */
import {
  formatShortcutLabel,
  matchesKeybindingShortcut,
  parseKeybindingShortcut,
  type KeybindingShortcut,
  type ShortcutEventLike
} from '@shared/keybindings'

const TERMINAL_TOGGLE_SHORTCUT = parseKeybindingShortcut('mod+j') as KeybindingShortcut

function currentPlatform(): string {
  return typeof navigator === 'undefined' ? '' : navigator.platform
}

export function isTerminalToggleShortcut(
  event: ShortcutEventLike,
  platform = currentPlatform()
): boolean {
  return matchesKeybindingShortcut(event, TERMINAL_TOGGLE_SHORTCUT, platform)
}

export function terminalToggleShortcutLabel(platform = currentPlatform()): string {
  return formatShortcutLabel(TERMINAL_TOGGLE_SHORTCUT, platform)
}
