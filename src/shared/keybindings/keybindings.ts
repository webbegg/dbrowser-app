// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Keybinding engine: shortcut parsing, `when` expression parsing, event
 * matching and the default bindings. Plain TypeScript port of the upstream
 * shared package (no Effect); the default list keeps only dbrowser commands.
 */
import {
  type KeybindingRule,
  type KeybindingShortcut,
  type KeybindingWhenNode,
  MAX_KEYBINDINGS_COUNT,
  MAX_WHEN_EXPRESSION_DEPTH,
  type ResolvedKeybindingRule,
  type ResolvedKeybindingsConfig
} from './types'

export interface ShortcutEventLike {
  getModifierState?: (key: 'AltGraph') => boolean
  type?: string
  code?: string
  key: string
  repeat?: boolean
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
}

export interface ShortcutModifierStateLike {
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
}

export const EVENT_CODE_SHORTCUT_KEYS: Readonly<Record<string, string>> = {
  Backquote: '`',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Digit0: '0',
  Digit1: '1',
  Digit2: '2',
  Digit3: '3',
  Digit4: '4',
  Digit5: '5',
  Digit6: '6',
  Digit7: '7',
  Digit8: '8',
  Digit9: '9',
  Equal: '=',
  Minus: '-',
  Period: '.',
  Quote: "'",
  Semicolon: ';',
  Slash: '/'
}

export function isMacPlatform(platform: string): boolean {
  return /mac|iphone|ipad|ipod/i.test(platform)
}

export function normalizeEventKey(key: string): string {
  const normalized = key.toLowerCase()
  if (normalized === 'esc') return 'escape'
  return normalized
}

export function shortcutKeyFromEvent(event: Pick<ShortcutEventLike, 'key' | 'code'>): string {
  const layoutKey = normalizeEventKey(event.key)
  if (/^[a-z]$/.test(layoutKey)) return layoutKey
  const physicalKey = event.code ? EVENT_CODE_SHORTCUT_KEYS[event.code] : undefined
  return physicalKey ?? layoutKey
}

export function resolveEventKeys(event: ShortcutEventLike): Set<string> {
  const layoutKey = normalizeEventKey(event.key)
  const keys = new Set([layoutKey])
  const letterCode = event.code?.match(/^Key([A-Z])$/)?.[1]
  if (letterCode && !/^[a-z]$/.test(layoutKey)) {
    keys.add(letterCode.toLowerCase())
  }
  keys.add(shortcutKeyFromEvent(event))
  return keys
}

export function matchesKeybindingShortcutModifiers(
  event: ShortcutModifierStateLike,
  shortcut: KeybindingShortcut,
  platform: string
): boolean {
  const useMetaForMod = isMacPlatform(platform)
  const expectedMeta = shortcut.metaKey || (shortcut.modKey && useMetaForMod)
  const expectedCtrl = shortcut.ctrlKey || (shortcut.modKey && !useMetaForMod)
  return (
    event.metaKey === expectedMeta &&
    event.ctrlKey === expectedCtrl &&
    event.shiftKey === shortcut.shiftKey &&
    event.altKey === shortcut.altKey
  )
}

export function matchesKeybindingShortcut(
  event: ShortcutEventLike,
  shortcut: KeybindingShortcut,
  platform: string
): boolean {
  if (
    !isMacPlatform(platform) &&
    event.getModifierState?.('AltGraph') &&
    !/^[a-z0-9]$/i.test(event.key)
  )
    return false
  if (!matchesKeybindingShortcutModifiers(event, shortcut, platform)) return false
  return resolveEventKeys(event).has(shortcut.key)
}

type WhenToken =
  | { type: 'identifier'; value: string }
  | { type: 'not' }
  | { type: 'and' }
  | { type: 'or' }
  | { type: 'lparen' }
  | { type: 'rparen' }

// Later rules win over earlier ones for the same chord, and labels show the
// last effective binding first, so the `mod+k` palette binding comes after
// its `mod+shift+p` alias.
export const DEFAULT_KEYBINDINGS: ReadonlyArray<KeybindingRule> = [
  { key: 'mod+b', command: 'sidebar.toggle' },
  { key: 'mod+[', command: 'navigation.back', when: '!terminalFocus' },
  { key: 'mod+]', command: 'navigation.forward', when: '!terminalFocus' },
  { key: 'mod+alt+b', command: 'rightPanel.toggle' },
  // Off macOS `mod+j` is Ctrl+J (line feed / accept-line), which belongs to
  // the shell: it toggles only outside the terminal, and is listed before
  // the Ctrl+` rule so labels there show the chord that works everywhere.
  { key: 'mod+j', command: 'terminal.toggle', when: '!isMac && !terminalFocus' },
  // Works inside the terminal on every platform (VS Code's chord).
  { key: 'ctrl+`', command: 'terminal.toggle' },
  // Cmd+J toggles from inside the terminal too, and is the macOS label.
  { key: 'mod+j', command: 'terminal.toggle', when: 'isMac' },
  // The project browser (its page, URL bar or navigation buttons) has focus.
  { key: 'mod+r', command: 'preview.refresh', when: 'previewFocus' },
  { key: 'mod+l', command: 'preview.focusUrl', when: 'previewFocus' },
  // The `mod++` alias comes first so labels show `mod+=`, the chord a US
  // layout types.
  { key: 'mod++', command: 'preview.zoomIn', when: 'previewFocus' },
  { key: 'mod+=', command: 'preview.zoomIn', when: 'previewFocus' },
  { key: 'mod+-', command: 'preview.zoomOut', when: 'previewFocus' },
  { key: 'mod+0', command: 'preview.resetZoom', when: 'previewFocus' },
  // Not an upstream binding: Chrome's macOS DevTools chord, on every platform.
  { key: 'mod+alt+i', command: 'preview.devtools', when: 'previewFocus' },
  { key: 'mod+shift+p', command: 'commandPalette.toggle', when: '!terminalFocus' },
  { key: 'mod+k', command: 'commandPalette.toggle', when: '!terminalFocus' },
  { key: 'mod+,', command: 'settings.open' }
]

function normalizeKeyToken(token: string): string {
  if (token === 'space') return ' '
  if (token === 'esc') return 'escape'
  return token
}

export function parseKeybindingShortcut(value: string): KeybindingShortcut | null {
  const rawTokens = value
    .toLowerCase()
    .split('+')
    .map((token) => token.trim())
  const tokens = [...rawTokens]
  let trailingEmptyCount = 0
  while (tokens[tokens.length - 1] === '') {
    trailingEmptyCount += 1
    tokens.pop()
  }
  if (trailingEmptyCount > 0) {
    tokens.push('+')
  }
  if (tokens.some((token) => token.length === 0)) {
    return null
  }
  if (tokens.length === 0) return null

  let key: string | null = null
  let metaKey = false
  let ctrlKey = false
  let shiftKey = false
  let altKey = false
  let modKey = false

  for (const token of tokens) {
    switch (token) {
      case 'cmd':
      case 'meta':
        metaKey = true
        break
      case 'ctrl':
      case 'control':
        ctrlKey = true
        break
      case 'shift':
        shiftKey = true
        break
      case 'alt':
      case 'option':
        altKey = true
        break
      case 'mod':
        modKey = true
        break
      default: {
        if (key !== null) return null
        key = normalizeKeyToken(token)
      }
    }
  }

  if (key === null) return null
  return {
    key,
    metaKey,
    ctrlKey,
    shiftKey,
    altKey,
    modKey
  }
}

function tokenizeWhenExpression(expression: string): WhenToken[] | null {
  const tokens: WhenToken[] = []
  let index = 0

  while (index < expression.length) {
    const current = expression[index]
    if (!current) break

    if (/\s/.test(current)) {
      index += 1
      continue
    }
    if (expression.startsWith('&&', index)) {
      tokens.push({ type: 'and' })
      index += 2
      continue
    }
    if (expression.startsWith('||', index)) {
      tokens.push({ type: 'or' })
      index += 2
      continue
    }
    if (current === '!') {
      tokens.push({ type: 'not' })
      index += 1
      continue
    }
    if (current === '(') {
      tokens.push({ type: 'lparen' })
      index += 1
      continue
    }
    if (current === ')') {
      tokens.push({ type: 'rparen' })
      index += 1
      continue
    }

    const identifier = /^[A-Za-z_][A-Za-z0-9_.-]*/.exec(expression.slice(index))
    if (!identifier) {
      return null
    }
    tokens.push({ type: 'identifier', value: identifier[0] })
    index += identifier[0].length
  }

  return tokens
}

export function parseKeybindingWhenExpression(expression: string): KeybindingWhenNode | null {
  const tokens = tokenizeWhenExpression(expression)
  if (!tokens || tokens.length === 0) return null
  let index = 0

  const parsePrimary = (depth: number): KeybindingWhenNode | null => {
    if (depth > MAX_WHEN_EXPRESSION_DEPTH) {
      return null
    }
    const token = tokens[index]
    if (!token) return null

    if (token.type === 'identifier') {
      index += 1
      return { type: 'identifier', name: token.value }
    }

    if (token.type === 'lparen') {
      index += 1
      const expressionNode = parseOr(depth + 1)
      const closeToken = tokens[index]
      if (!expressionNode || !closeToken || closeToken.type !== 'rparen') {
        return null
      }
      index += 1
      return expressionNode
    }

    return null
  }

  const parseUnary = (depth: number): KeybindingWhenNode | null => {
    let notCount = 0
    while (tokens[index]?.type === 'not') {
      index += 1
      notCount += 1
      if (notCount > MAX_WHEN_EXPRESSION_DEPTH) {
        return null
      }
    }

    let node = parsePrimary(depth)
    if (!node) return null

    while (notCount > 0) {
      node = { type: 'not', node }
      notCount -= 1
    }

    return node
  }

  const parseAnd = (depth: number): KeybindingWhenNode | null => {
    let left = parseUnary(depth)
    if (!left) return null

    while (tokens[index]?.type === 'and') {
      index += 1
      const right = parseUnary(depth)
      if (!right) return null
      left = { type: 'and', left, right }
    }

    return left
  }

  const parseOr = (depth: number): KeybindingWhenNode | null => {
    let left = parseAnd(depth)
    if (!left) return null

    while (tokens[index]?.type === 'or') {
      index += 1
      const right = parseAnd(depth)
      if (!right) return null
      left = { type: 'or', left, right }
    }

    return left
  }

  const ast = parseOr(0)
  if (!ast || index !== tokens.length) return null
  return ast
}

export function compileResolvedKeybindingRule(rule: KeybindingRule): ResolvedKeybindingRule | null {
  const shortcut = parseKeybindingShortcut(rule.key)
  if (!shortcut) return null

  if (rule.when !== undefined) {
    const whenAst = parseKeybindingWhenExpression(rule.when)
    if (!whenAst) return null
    return {
      command: rule.command,
      shortcut,
      whenAst
    }
  }

  return {
    command: rule.command,
    shortcut
  }
}

export function compileResolvedKeybindingsConfig(
  config: ReadonlyArray<KeybindingRule>
): ResolvedKeybindingsConfig {
  const compiled: ResolvedKeybindingRule[] = []
  for (const rule of config) {
    const result = compileResolvedKeybindingRule(rule)
    if (result) {
      compiled.push(result)
    }
  }
  return compiled.slice(-MAX_KEYBINDINGS_COUNT)
}

export const DEFAULT_RESOLVED_KEYBINDINGS = compileResolvedKeybindingsConfig(DEFAULT_KEYBINDINGS)

export function mergeWithDefaultKeybindings(
  custom: ResolvedKeybindingsConfig
): ResolvedKeybindingsConfig {
  if (custom.length === 0) {
    return [...DEFAULT_RESOLVED_KEYBINDINGS]
  }

  const overriddenCommands = new Set(custom.map((binding) => binding.command))
  const retainedDefaults = DEFAULT_RESOLVED_KEYBINDINGS.filter(
    (binding) => !overriddenCommands.has(binding.command)
  )
  const merged = [...retainedDefaults, ...custom]

  if (merged.length <= MAX_KEYBINDINGS_COUNT) {
    return merged
  }

  return merged.slice(-MAX_KEYBINDINGS_COUNT)
}
