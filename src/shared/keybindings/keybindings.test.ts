// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// Ported from the upstream web keybindings tests and the server parser tests.
// Upstream-only commands are replaced with dbrowser commands; the behavior
// under test (when clauses, precedence, physical keys, labels) is unchanged.
import { assert, describe, it } from 'vitest'

import {
  compileResolvedKeybindingRule,
  compileResolvedKeybindingsConfig,
  DEFAULT_RESOLVED_KEYBINDINGS,
  effectiveShortcutsForCommand,
  formatShortcutLabel,
  mergeWithDefaultKeybindings,
  parseKeybindingShortcut,
  resolveShortcutCommand,
  shortcutLabelForCommand,
  type KeybindingCommand,
  type KeybindingShortcut,
  type KeybindingWhenNode,
  type ResolvedKeybindingsConfig,
  type ShortcutEventLike
} from './index'

function event(overrides: Partial<ShortcutEventLike> = {}): ShortcutEventLike {
  return {
    key: 'j',
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...overrides
  }
}

function modShortcut(
  key: string,
  overrides: Partial<Omit<KeybindingShortcut, 'key'>> = {}
): KeybindingShortcut {
  return {
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    modKey: true,
    ...overrides
  }
}

function whenIdentifier(name: string): KeybindingWhenNode {
  return { type: 'identifier', name }
}

function whenNot(node: KeybindingWhenNode): KeybindingWhenNode {
  return { type: 'not', node }
}

function whenAnd(left: KeybindingWhenNode, right: KeybindingWhenNode): KeybindingWhenNode {
  return { type: 'and', left, right }
}

interface TestBinding {
  shortcut: KeybindingShortcut
  command: KeybindingCommand
  whenAst?: KeybindingWhenNode
}

function compile(bindings: TestBinding[]): ResolvedKeybindingsConfig {
  return bindings.map((binding) => ({
    command: binding.command,
    shortcut: binding.shortcut,
    ...(binding.whenAst ? { whenAst: binding.whenAst } : {})
  }))
}

const DEFAULT_BINDINGS = compile([
  { shortcut: modShortcut('b', { altKey: true }), command: 'rightPanel.toggle' },
  {
    shortcut: modShortcut('k'),
    command: 'commandPalette.toggle',
    whenAst: whenNot(whenIdentifier('terminalFocus'))
  },
  { shortcut: modShortcut(','), command: 'settings.open' },
  {
    shortcut: modShortcut('[', { shiftKey: true }),
    command: 'navigation.back',
    whenAst: whenNot(whenIdentifier('terminalFocus'))
  },
  {
    shortcut: modShortcut(']', { shiftKey: true }),
    command: 'navigation.forward',
    whenAst: whenNot(whenIdentifier('terminalFocus'))
  }
])

describe('parseKeybindingShortcut', () => {
  it('parses shortcuts including plus key', () => {
    assert.deepEqual(parseKeybindingShortcut('mod+j'), {
      key: 'j',
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      modKey: true
    })
    assert.deepEqual(parseKeybindingShortcut('mod++'), {
      key: '+',
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      modKey: true
    })
  })
})

describe('compileResolvedKeybindingRule', () => {
  it('compiles valid rule with parsed when AST', () => {
    const compiled = compileResolvedKeybindingRule({
      key: 'mod+d',
      command: 'rightPanel.toggle',
      when: 'terminalOpen && !terminalFocus'
    })

    assert.deepEqual(compiled, {
      command: 'rightPanel.toggle',
      shortcut: {
        key: 'd',
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        modKey: true
      },
      whenAst: {
        type: 'and',
        left: { type: 'identifier', name: 'terminalOpen' },
        right: {
          type: 'not',
          node: { type: 'identifier', name: 'terminalFocus' }
        }
      }
    })
  })

  it('rejects invalid rules', () => {
    assert.isNull(
      compileResolvedKeybindingRule({
        key: 'mod+shift+d+o',
        command: 'rightPanel.toggle'
      })
    )

    assert.isNull(
      compileResolvedKeybindingRule({
        key: 'mod+d',
        command: 'rightPanel.toggle',
        when: 'terminalFocus && ('
      })
    )

    assert.isNull(
      compileResolvedKeybindingRule({
        key: 'mod+d',
        command: 'rightPanel.toggle',
        when: `${'!'.repeat(300)}terminalFocus`
      })
    )
  })
})

describe('when clauses', () => {
  it('supports when expressions', () => {
    const keybindings = compile([
      {
        shortcut: modShortcut('\\'),
        command: 'rightPanel.toggle',
        whenAst: whenAnd(whenIdentifier('terminalOpen'), whenNot(whenIdentifier('terminalFocus')))
      },
      { shortcut: modShortcut('j'), command: 'preview.devtools' }
    ])
    assert.strictEqual(
      resolveShortcutCommand(event({ key: '\\', ctrlKey: true }), keybindings, {
        platform: 'Win32',
        context: { terminalOpen: true, terminalFocus: false }
      }),
      'rightPanel.toggle'
    )
    assert.isNull(
      resolveShortcutCommand(event({ key: '\\', ctrlKey: true }), keybindings, {
        platform: 'Win32',
        context: { terminalOpen: false, terminalFocus: false }
      })
    )
  })

  it('supports when boolean literals', () => {
    const keybindings = compile([
      { shortcut: modShortcut('n'), command: 'preview.devtools', whenAst: whenIdentifier('true') },
      { shortcut: modShortcut('m'), command: 'preview.devtools', whenAst: whenIdentifier('false') }
    ])

    assert.strictEqual(
      resolveShortcutCommand(event({ key: 'n', ctrlKey: true }), keybindings, {
        platform: 'Linux'
      }),
      'preview.devtools'
    )
    assert.isNull(
      resolveShortcutCommand(event({ key: 'm', ctrlKey: true }), keybindings, {
        platform: 'Linux'
      })
    )
  })
})

describe('shortcutLabelForCommand', () => {
  it('returns the effective binding label', () => {
    const bindings = compile([
      {
        shortcut: modShortcut('\\'),
        command: 'rightPanel.toggle',
        whenAst: whenIdentifier('terminalFocus')
      },
      {
        shortcut: modShortcut('\\', { shiftKey: true }),
        command: 'rightPanel.toggle',
        whenAst: whenNot(whenIdentifier('terminalFocus'))
      }
    ])
    assert.strictEqual(
      shortcutLabelForCommand(bindings, 'rightPanel.toggle', {
        platform: 'Linux',
        context: { terminalFocus: false }
      }),
      'Ctrl+Shift+\\'
    )
  })

  it('returns effective labels for app commands', () => {
    assert.strictEqual(shortcutLabelForCommand(DEFAULT_BINDINGS, 'settings.open', 'MacIntel'), '⌘,')
    assert.strictEqual(
      shortcutLabelForCommand(DEFAULT_BINDINGS, 'rightPanel.toggle', 'MacIntel'),
      '⌥⌘B'
    )
    assert.strictEqual(
      shortcutLabelForCommand(DEFAULT_BINDINGS, 'commandPalette.toggle', 'MacIntel'),
      '⌘K'
    )
    assert.strictEqual(
      shortcutLabelForCommand(DEFAULT_BINDINGS, 'settings.open', 'Linux'),
      'Ctrl+,'
    )
    assert.strictEqual(
      shortcutLabelForCommand(DEFAULT_BINDINGS, 'navigation.back', 'Linux'),
      'Ctrl+Shift+['
    )
  })

  it('returns null for commands shadowed by a later conflicting shortcut', () => {
    const bindings = compile([
      { shortcut: modShortcut('1', { shiftKey: true }), command: 'preview.devtools' },
      { shortcut: modShortcut('1', { shiftKey: true }), command: 'rightPanel.toggle' }
    ])

    assert.isNull(shortcutLabelForCommand(bindings, 'preview.devtools', 'MacIntel'))
    assert.strictEqual(shortcutLabelForCommand(bindings, 'rightPanel.toggle', 'MacIntel'), '⇧⌘1')
  })

  it('respects when-context while resolving labels', () => {
    const bindings = compile([
      { shortcut: modShortcut('d'), command: 'preview.devtools' },
      {
        shortcut: modShortcut('d'),
        command: 'rightPanel.toggle',
        whenAst: whenIdentifier('terminalFocus')
      }
    ])

    assert.strictEqual(
      shortcutLabelForCommand(bindings, 'preview.devtools', {
        platform: 'Linux',
        context: { terminalFocus: false }
      }),
      'Ctrl+D'
    )
    assert.isNull(
      shortcutLabelForCommand(bindings, 'preview.devtools', {
        platform: 'Linux',
        context: { terminalFocus: true }
      })
    )
    assert.strictEqual(
      shortcutLabelForCommand(bindings, 'rightPanel.toggle', {
        platform: 'Linux',
        context: { terminalFocus: true }
      }),
      'Ctrl+D'
    )
  })
})

describe('effectiveShortcutsForCommand', () => {
  it('skips shortcuts claimed by a later binding', () => {
    const bindings = compile([
      { shortcut: modShortcut('k'), command: 'commandPalette.toggle' },
      { shortcut: modShortcut('p', { shiftKey: true }), command: 'commandPalette.toggle' },
      { shortcut: modShortcut('k'), command: 'preview.devtools' }
    ])
    assert.deepEqual(
      effectiveShortcutsForCommand(bindings, 'commandPalette.toggle', { platform: 'MacIntel' }),
      [modShortcut('p', { shiftKey: true })]
    )
  })
})

describe('app shortcuts', () => {
  it('matches commandPalette.toggle shortcut outside terminal focus', () => {
    assert.strictEqual(
      resolveShortcutCommand(event({ key: 'k', metaKey: true }), DEFAULT_BINDINGS, {
        platform: 'MacIntel',
        context: { terminalFocus: false }
      }),
      'commandPalette.toggle'
    )
    assert.notStrictEqual(
      resolveShortcutCommand(event({ key: 'k', metaKey: true }), DEFAULT_BINDINGS, {
        platform: 'MacIntel',
        context: { terminalFocus: true }
      }),
      'commandPalette.toggle'
    )
  })
})

describe('cross-command precedence', () => {
  it('uses when + order so a later focused rule overrides a global rule', () => {
    const keybindings = compile([
      { shortcut: modShortcut('n'), command: 'preview.devtools' },
      {
        shortcut: modShortcut('n'),
        command: 'rightPanel.toggle',
        whenAst: whenIdentifier('terminalFocus')
      }
    ])

    assert.strictEqual(
      resolveShortcutCommand(event({ key: 'n', metaKey: true }), keybindings, {
        platform: 'MacIntel',
        context: { terminalFocus: true }
      }),
      'rightPanel.toggle'
    )
    assert.strictEqual(
      resolveShortcutCommand(event({ key: 'n', metaKey: true }), keybindings, {
        platform: 'MacIntel',
        context: { terminalFocus: false }
      }),
      'preview.devtools'
    )
  })

  it('still lets a later global rule win when both rules match', () => {
    const keybindings = compile([
      {
        shortcut: modShortcut('n'),
        command: 'rightPanel.toggle',
        whenAst: whenIdentifier('terminalFocus')
      },
      { shortcut: modShortcut('n'), command: 'preview.devtools' }
    ])

    assert.strictEqual(
      resolveShortcutCommand(event({ key: 'n', ctrlKey: true }), keybindings, {
        platform: 'Linux',
        context: { terminalFocus: true }
      }),
      'preview.devtools'
    )
  })
})

describe('resolveShortcutCommand', () => {
  it('binds no command to mod+b, since there is no sidebar to toggle', () => {
    const cmdB = event({ key: 'b', code: 'KeyB', metaKey: true })
    assert.isNull(
      resolveShortcutCommand(cmdB, DEFAULT_RESOLVED_KEYBINDINGS, { platform: 'MacIntel' })
    )
  })

  it('toggles the terminal drawer with mod+j, from inside the terminal only on macOS', () => {
    const cmdJ = event({ key: 'j', code: 'KeyJ', metaKey: true })
    const ctrlJ = event({ key: 'j', code: 'KeyJ', ctrlKey: true })
    assert.strictEqual(
      resolveShortcutCommand(cmdJ, DEFAULT_RESOLVED_KEYBINDINGS, { platform: 'MacIntel' }),
      'terminal.toggle'
    )
    assert.strictEqual(
      resolveShortcutCommand(ctrlJ, DEFAULT_RESOLVED_KEYBINDINGS, { platform: 'Win32' }),
      'terminal.toggle'
    )
    assert.strictEqual(
      resolveShortcutCommand(cmdJ, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform: 'MacIntel',
        context: { terminalFocus: true }
      }),
      'terminal.toggle'
    )
    assert.isNull(
      resolveShortcutCommand(ctrlJ, DEFAULT_RESOLVED_KEYBINDINGS, { platform: 'MacIntel' })
    )
    assert.strictEqual(
      shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, 'terminal.toggle', 'MacIntel'),
      '⌘J'
    )
    // Off macOS the label names the chord that also works inside the shell.
    assert.strictEqual(
      shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, 'terminal.toggle', 'Win32'),
      'Ctrl+`'
    )
    assert.strictEqual(
      shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, 'terminal.toggle', 'Linux x86_64'),
      'Ctrl+`'
    )
  })

  it('leaves Ctrl+J to the shell off macOS and toggles with Ctrl+` there instead', () => {
    const ctrlJ = event({ key: 'j', code: 'KeyJ', ctrlKey: true })
    const ctrlBackquote = event({ key: '`', code: 'Backquote', ctrlKey: true })
    for (const platform of ['Win32', 'Linux x86_64']) {
      assert.isNull(
        resolveShortcutCommand(ctrlJ, DEFAULT_RESOLVED_KEYBINDINGS, {
          platform,
          context: { terminalFocus: true }
        })
      )
      assert.strictEqual(
        resolveShortcutCommand(ctrlBackquote, DEFAULT_RESOLVED_KEYBINDINGS, {
          platform,
          context: { terminalFocus: true }
        }),
        'terminal.toggle'
      )
      assert.strictEqual(
        resolveShortcutCommand(ctrlBackquote, DEFAULT_RESOLVED_KEYBINDINGS, { platform }),
        'terminal.toggle'
      )
    }
  })

  it('navigates history with mod+[ and mod+] outside the terminal', () => {
    const back = event({ key: '[', code: 'BracketLeft', metaKey: true })
    const forward = event({ key: ']', code: 'BracketRight', ctrlKey: true })
    assert.strictEqual(
      resolveShortcutCommand(back, DEFAULT_RESOLVED_KEYBINDINGS, { platform: 'MacIntel' }),
      'navigation.back'
    )
    assert.strictEqual(
      resolveShortcutCommand(forward, DEFAULT_RESOLVED_KEYBINDINGS, { platform: 'Linux' }),
      'navigation.forward'
    )
    assert.isNull(
      resolveShortcutCommand(back, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform: 'MacIntel',
        context: { terminalFocus: true }
      })
    )
  })

  it('binds the browser commands only while the browser has focus', () => {
    const cases: Array<[Partial<ShortcutEventLike>, KeybindingCommand]> = [
      [{ key: 'r', code: 'KeyR' }, 'preview.refresh'],
      [{ key: 'l', code: 'KeyL' }, 'preview.focusUrl'],
      [{ key: '=', code: 'Equal' }, 'preview.zoomIn'],
      [{ key: '-', code: 'Minus' }, 'preview.zoomOut'],
      [{ key: '0', code: 'Digit0' }, 'preview.resetZoom'],
      [{ key: 'ˆ', code: 'KeyI', altKey: true }, 'preview.devtools']
    ]
    for (const [overrides, command] of cases) {
      const chord = event({ metaKey: true, ...overrides })
      assert.strictEqual(
        resolveShortcutCommand(chord, DEFAULT_RESOLVED_KEYBINDINGS, {
          platform: 'MacIntel',
          context: { previewFocus: true }
        }),
        command
      )
      assert.isNull(
        resolveShortcutCommand(chord, DEFAULT_RESOLVED_KEYBINDINGS, { platform: 'MacIntel' })
      )
    }
    assert.strictEqual(
      resolveShortcutCommand(
        event({ key: 'r', code: 'KeyR', ctrlKey: true }),
        DEFAULT_RESOLVED_KEYBINDINGS,
        { platform: 'Win32', context: { previewFocus: true } }
      ),
      'preview.refresh'
    )
    // The `mod++` alias (a layout with an unshifted plus key).
    assert.strictEqual(
      resolveShortcutCommand(
        event({ key: '+', code: 'BracketRight', ctrlKey: true }),
        DEFAULT_RESOLVED_KEYBINDINGS,
        { platform: 'Linux', context: { previewFocus: true } }
      ),
      'preview.zoomIn'
    )
    assert.strictEqual(
      shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, 'preview.zoomIn', {
        platform: 'MacIntel',
        context: { previewFocus: true }
      }),
      '⌘='
    )
    assert.isNull(
      shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, 'preview.refresh', 'MacIntel')
    )
  })

  it('matches bracket shortcuts using the physical key code', () => {
    assert.strictEqual(
      resolveShortcutCommand(
        event({ key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true }),
        DEFAULT_BINDINGS,
        { platform: 'MacIntel' }
      ),
      'navigation.back'
    )
    assert.strictEqual(
      resolveShortcutCommand(
        event({ key: '}', code: 'BracketRight', ctrlKey: true, shiftKey: true }),
        DEFAULT_BINDINGS,
        { platform: 'Linux' }
      ),
      'navigation.forward'
    )
  })

  it('matches punctuation shortcuts by physical key across keyboard layouts', () => {
    const keybindings = compile([
      { shortcut: modShortcut("'", { shiftKey: true }), command: 'preview.devtools' }
    ])

    assert.strictEqual(
      resolveShortcutCommand(
        event({ key: '@', code: 'Quote', metaKey: true, shiftKey: true }),
        keybindings,
        { platform: 'MacIntel' }
      ),
      'preview.devtools'
    )
    assert.isNull(
      resolveShortcutCommand(
        event({ key: '"', code: 'Digit2', metaKey: true, shiftKey: true }),
        keybindings,
        { platform: 'MacIntel' }
      )
    )
  })

  it('does not let a punctuation position shadow a Latin layout key', () => {
    const keybindings = compile([
      { shortcut: modShortcut('m'), command: 'rightPanel.toggle' },
      { shortcut: modShortcut(';'), command: 'preview.devtools' }
    ])

    assert.strictEqual(
      resolveShortcutCommand(event({ key: 'm', code: 'Semicolon', metaKey: true }), keybindings, {
        platform: 'MacIntel'
      }),
      'rightPanel.toggle'
    )
  })

  it('matches Option-modified letters using the physical key code on macOS', () => {
    assert.strictEqual(
      resolveShortcutCommand(
        event({ key: '∫', code: 'KeyB', metaKey: true, altKey: true }),
        DEFAULT_BINDINGS,
        { platform: 'MacIntel' }
      ),
      'rightPanel.toggle'
    )
  })

  it('matches non-Latin layout letters using the physical key code', () => {
    const keybindings = compile([{ shortcut: modShortcut('d'), command: 'preview.devtools' }])

    assert.strictEqual(
      resolveShortcutCommand(event({ key: 'в', code: 'KeyD', metaKey: true }), keybindings, {
        platform: 'MacIntel'
      }),
      'preview.devtools'
    )
  })

  it('ignores the physical key code when the layout types a different Latin letter', () => {
    const keybindings = compile([{ shortcut: modShortcut('d'), command: 'preview.devtools' }])

    // On a remapped layout the physical D key types "a"; only the physical
    // key whose layout output is "d" may trigger the shortcut.
    assert.isNull(
      resolveShortcutCommand(event({ key: 'a', code: 'KeyD', metaKey: true }), keybindings, {
        platform: 'MacIntel'
      })
    )
    assert.strictEqual(
      resolveShortcutCommand(event({ key: 'd', code: 'KeyL', metaKey: true }), keybindings, {
        platform: 'MacIntel'
      }),
      'preview.devtools'
    )
  })

  it('leaves AltGr text entry alone with a custom Alt binding', () => {
    const altBindings = compileResolvedKeybindingsConfig([
      { key: 'mod+alt+e', command: 'rightPanel.toggle' }
    ])
    for (const platform of ['Win32', 'Linux']) {
      const input = event({
        key: '€',
        code: 'KeyE',
        ctrlKey: true,
        altKey: true,
        getModifierState: (key) => key === 'AltGraph'
      })
      assert.isNull(resolveShortcutCommand(input, altBindings, { platform }))
      assert.strictEqual(
        resolveShortcutCommand({ ...input, getModifierState: () => false }, altBindings, {
          platform
        }),
        'rightPanel.toggle'
      )
    }
  })

  it('keeps Firefox modifier reporting usable on Windows and macOS', () => {
    const altBindings = compileResolvedKeybindingsConfig([
      { key: 'mod+alt+e', command: 'rightPanel.toggle' }
    ])
    const getModifierState = (key: string): boolean => key === 'AltGraph'
    assert.strictEqual(
      resolveShortcutCommand(
        event({ key: 'e', ctrlKey: true, altKey: true, getModifierState }),
        altBindings,
        { platform: 'Win32' }
      ),
      'rightPanel.toggle'
    )
    assert.strictEqual(
      resolveShortcutCommand(
        event({ key: '´', code: 'KeyE', metaKey: true, altKey: true, getModifierState }),
        altBindings,
        { platform: 'MacIntel' }
      ),
      'rightPanel.toggle'
    )
  })
})

describe('formatShortcutLabel', () => {
  it('formats labels for macOS', () => {
    assert.strictEqual(formatShortcutLabel(modShortcut('d', { shiftKey: true }), 'MacIntel'), '⇧⌘D')
  })

  it('formats labels for non-macOS', () => {
    assert.strictEqual(
      formatShortcutLabel(modShortcut('d', { shiftKey: true }), 'Linux'),
      'Ctrl+Shift+D'
    )
  })

  it('formats labels for plus key', () => {
    assert.strictEqual(formatShortcutLabel(modShortcut('+'), 'MacIntel'), '⌘+')
    assert.strictEqual(formatShortcutLabel(modShortcut('+'), 'Linux'), 'Ctrl++')
  })
})

describe('plus key parsing', () => {
  it('matches the plus key shortcut', () => {
    const plusBindings = compile([{ shortcut: modShortcut('+'), command: 'preview.devtools' }])
    assert.strictEqual(
      resolveShortcutCommand(event({ key: '+', metaKey: true }), plusBindings, {
        platform: 'MacIntel'
      }),
      'preview.devtools'
    )
    assert.strictEqual(
      resolveShortcutCommand(event({ key: '+', ctrlKey: true }), plusBindings, {
        platform: 'Linux'
      }),
      'preview.devtools'
    )
  })
})

describe('mergeWithDefaultKeybindings', () => {
  it('replaces the defaults of overridden commands only', () => {
    const custom = compileResolvedKeybindingsConfig([{ key: 'mod+j', command: 'preview.devtools' }])
    const merged = mergeWithDefaultKeybindings(custom)
    assert.strictEqual(shortcutLabelForCommand(merged, 'preview.devtools', 'MacIntel'), '⌘J')
    assert.strictEqual(shortcutLabelForCommand(merged, 'commandPalette.toggle', 'MacIntel'), '⌘K')
  })
})
