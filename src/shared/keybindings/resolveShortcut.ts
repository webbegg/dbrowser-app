// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Resolves keyboard events to commands and formats shortcut labels. Ported
 * from the upstream web keybindings module; terminal, thread-jump, model
 * picker and project-script helpers are not ported.
 */
import { isMacPlatform, matchesKeybindingShortcut, type ShortcutEventLike } from './keybindings'
import type {
  KeybindingCommand,
  KeybindingShortcut,
  KeybindingWhenNode,
  ResolvedKeybindingsConfig
} from './types'

/**
 * Context identifiers a `when` clause can read. Each caller sets the ones it
 * knows (the terminal sets `terminalFocus`, the app shortcuts `previewFocus`);
 * the rest are false.
 */
export interface ShortcutMatchContext {
  terminalFocus: boolean
  terminalOpen: boolean
  previewFocus: boolean
  previewOpen: boolean
  isWeb: boolean
  isDesktop: boolean
  /** Derived from the platform; lets a binding differ between macOS and the rest. */
  isMac: boolean
  /** A text field, textarea, select or rich-text editor owns the keyboard.
      Optional: only chords that collide with native editing consult it. */
  editableFocus?: boolean
  [key: string]: boolean | undefined
}

export interface ShortcutMatchOptions {
  platform?: string
  context?: Partial<ShortcutMatchContext>
}

function currentPlatform(): string {
  // Shared with the main process build, which has no DOM lib types.
  return (globalThis as { navigator?: { platform?: string } }).navigator?.platform ?? ''
}

function resolvePlatform(options: ShortcutMatchOptions | undefined): string {
  return options?.platform ?? currentPlatform()
}

function resolveContext(options: ShortcutMatchOptions | undefined): ShortcutMatchContext {
  // dbrowser only ships as a desktop app, so the desktop context is the default.
  return {
    terminalFocus: false,
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    isWeb: false,
    isDesktop: true,
    isMac: isMacPlatform(resolvePlatform(options)),
    editableFocus: false,
    ...options?.context
  }
}

function evaluateWhenNode(node: KeybindingWhenNode, context: ShortcutMatchContext): boolean {
  switch (node.type) {
    case 'identifier':
      if (node.name === 'true') return true
      if (node.name === 'false') return false
      return Boolean(context[node.name])
    case 'not':
      return !evaluateWhenNode(node.node, context)
    case 'and':
      return evaluateWhenNode(node.left, context) && evaluateWhenNode(node.right, context)
    case 'or':
      return evaluateWhenNode(node.left, context) || evaluateWhenNode(node.right, context)
  }
}

function matchesWhenClause(
  whenAst: KeybindingWhenNode | undefined,
  context: ShortcutMatchContext
): boolean {
  if (!whenAst) return true
  return evaluateWhenNode(whenAst, context)
}

export function shortcutConflictKey(
  shortcut: KeybindingShortcut,
  platform = currentPlatform()
): string {
  const useMetaForMod = isMacPlatform(platform)
  const metaKey = shortcut.metaKey || (shortcut.modKey && useMetaForMod)
  const ctrlKey = shortcut.ctrlKey || (shortcut.modKey && !useMetaForMod)
  return [
    shortcut.key,
    metaKey ? 'meta' : '',
    ctrlKey ? 'ctrl' : '',
    shortcut.shiftKey ? 'shift' : '',
    shortcut.altKey ? 'alt' : ''
  ].join('|')
}

export function effectiveShortcutsForCommand(
  keybindings: ResolvedKeybindingsConfig,
  command: KeybindingCommand,
  options?: ShortcutMatchOptions
): KeybindingShortcut[] {
  const platform = resolvePlatform(options)
  const context = resolveContext(options)
  const claimedShortcuts = new Set<string>()
  const effective: KeybindingShortcut[] = []

  for (let index = keybindings.length - 1; index >= 0; index -= 1) {
    const binding = keybindings[index]
    if (!binding) continue
    if (!matchesWhenClause(binding.whenAst, context)) continue

    const conflictKey = shortcutConflictKey(binding.shortcut, platform)
    if (claimedShortcuts.has(conflictKey)) {
      continue
    }

    claimedShortcuts.add(conflictKey)
    if (binding.command === command) {
      effective.push(binding.shortcut)
    }
  }

  return effective
}

function findEffectiveShortcutForCommand(
  keybindings: ResolvedKeybindingsConfig,
  command: KeybindingCommand,
  options?: ShortcutMatchOptions
): KeybindingShortcut | null {
  return effectiveShortcutsForCommand(keybindings, command, options)[0] ?? null
}

export function resolveShortcutCommand(
  event: ShortcutEventLike,
  keybindings: ResolvedKeybindingsConfig,
  options?: ShortcutMatchOptions
): KeybindingCommand | null {
  const platform = resolvePlatform(options)
  const context = resolveContext(options)

  for (let index = keybindings.length - 1; index >= 0; index -= 1) {
    const binding = keybindings[index]
    if (!binding) continue
    if (!matchesWhenClause(binding.whenAst, context)) continue
    if (!matchesKeybindingShortcut(event, binding.shortcut, platform)) continue
    return binding.command
  }
  return null
}

export function formatShortcutKeyLabel(key: string): string {
  if (key === ' ') return 'Space'
  if (key.length === 1) return key.toUpperCase()
  if (key === 'escape') return 'Esc'
  if (key === 'arrowup') return 'Up'
  if (key === 'arrowdown') return 'Down'
  if (key === 'arrowleft') return 'Left'
  if (key === 'arrowright') return 'Right'
  return key.slice(0, 1).toUpperCase() + key.slice(1)
}

export function formatShortcutLabel(
  shortcut: KeybindingShortcut,
  platform = currentPlatform()
): string {
  const keyLabel = formatShortcutKeyLabel(shortcut.key)
  const useMetaForMod = isMacPlatform(platform)
  const showMeta = shortcut.metaKey || (shortcut.modKey && useMetaForMod)
  const showCtrl = shortcut.ctrlKey || (shortcut.modKey && !useMetaForMod)
  const showAlt = shortcut.altKey
  const showShift = shortcut.shiftKey

  if (useMetaForMod) {
    return `${showCtrl ? '⌃' : ''}${showAlt ? '⌥' : ''}${showShift ? '⇧' : ''}${showMeta ? '⌘' : ''}${keyLabel}`
  }

  const parts: string[] = []
  if (showCtrl) parts.push('Ctrl')
  if (showAlt) parts.push('Alt')
  if (showShift) parts.push('Shift')
  if (showMeta) parts.push('Meta')
  parts.push(keyLabel)
  return parts.join('+')
}

export function shortcutLabelForCommand(
  keybindings: ResolvedKeybindingsConfig,
  command: KeybindingCommand | null,
  options?: string | ShortcutMatchOptions
): string | null {
  if (command === null) return null
  const resolvedOptions =
    typeof options === 'string' ? ({ platform: options } satisfies ShortcutMatchOptions) : options
  const platform = resolvePlatform(resolvedOptions)
  const shortcut = findEffectiveShortcutForCommand(keybindings, command, resolvedOptions)
  return shortcut ? formatShortcutLabel(shortcut, platform) : null
}
