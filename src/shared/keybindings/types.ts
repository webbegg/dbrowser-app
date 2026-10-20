// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Keybinding contract types. Upstream defines these as Effect schemas in its
 * contracts package; here they are plain TypeScript types with the same names.
 */

export const MAX_WHEN_EXPRESSION_DEPTH = 64

export const MAX_KEYBINDINGS_COUNT = 256

/** Commands dbrowser binds to shortcuts. Upstream-only commands are not ported. */
export const KEYBINDING_COMMANDS = [
  'commandPalette.toggle',
  'sidebar.toggle',
  'rightPanel.toggle',
  'terminal.toggle',
  'settings.open',
  'navigation.back',
  'navigation.forward',
  'preview.refresh',
  'preview.focusUrl',
  'preview.zoomIn',
  'preview.zoomOut',
  'preview.resetZoom',
  'preview.devtools'
] as const

export type KeybindingCommand = (typeof KEYBINDING_COMMANDS)[number]

export interface KeybindingRule {
  readonly key: string
  readonly command: KeybindingCommand
  readonly when?: string
}

export interface KeybindingShortcut {
  readonly key: string
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly modKey: boolean
}

export type KeybindingWhenNode =
  | { type: 'identifier'; name: string }
  | { type: 'not'; node: KeybindingWhenNode }
  | { type: 'and'; left: KeybindingWhenNode; right: KeybindingWhenNode }
  | { type: 'or'; left: KeybindingWhenNode; right: KeybindingWhenNode }

export interface ResolvedKeybindingRule {
  readonly command: KeybindingCommand
  readonly shortcut: KeybindingShortcut
  readonly whenAst?: KeybindingWhenNode
}

export type ResolvedKeybindingsConfig = ReadonlyArray<ResolvedKeybindingRule>
