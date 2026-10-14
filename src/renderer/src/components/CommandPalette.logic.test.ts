// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// Ported from the upstream palette logic tests. Thread, browse and overlay-mode
// cases are not ported with their features; settings-search cases keep their
// fixtures because dbrowser keeps the settings search group.
import { describe, expect, it, vi } from 'vitest'

import {
  buildCommandPaletteRows,
  buildRootGroups,
  filterCommandPaletteGroups,
  findHighlightedCommandPaletteItem,
  getCommandPaletteInputPlaceholder,
  getCommandPaletteMode,
  reduceCommandPaletteUiState,
  type CommandPaletteActionItem,
  type CommandPaletteGroup
} from './CommandPalette.logic'

describe('reduceCommandPaletteUiState', () => {
  const closedState = { open: false, openIntent: null } as const

  it('toggles the palette open and closed', () => {
    const opened = reduceCommandPaletteUiState(closedState, { _tag: 'Toggle' })
    expect(opened).toEqual({ open: true, openIntent: null })
    expect(reduceCommandPaletteUiState(opened, { _tag: 'Toggle' })).toEqual({
      open: false,
      openIntent: null
    })
  })

  it('opens search and replaces an earlier search', () => {
    const first = reduceCommandPaletteUiState(closedState, {
      _tag: 'OpenSearch',
      query: 'settings'
    })
    expect(first).toEqual({
      open: true,
      openIntent: { kind: 'search', query: 'settings' }
    })
    const second = reduceCommandPaletteUiState(first, { _tag: 'OpenSearch', query: 'pull' })
    expect(second.openIntent).toEqual({ kind: 'search', query: 'pull' })
    expect(
      reduceCommandPaletteUiState(second, { _tag: 'SetOpen', open: false }).openIntent
    ).toBeNull()
  })

  it('routes the add-project intent to an open palette', () => {
    expect(reduceCommandPaletteUiState(closedState, { _tag: 'OpenAddProject' })).toEqual({
      open: true,
      openIntent: { kind: 'add-project' }
    })
  })

  it('keeps a pending intent when opened and clears it once handled', () => {
    const withIntent = reduceCommandPaletteUiState(closedState, { _tag: 'OpenAddProject' })
    expect(reduceCommandPaletteUiState(withIntent, { _tag: 'SetOpen', open: true })).toEqual(
      withIntent
    )
    expect(reduceCommandPaletteUiState(withIntent, { _tag: 'ClearOpenIntent' })).toEqual({
      open: true,
      openIntent: null
    })
    expect(reduceCommandPaletteUiState(closedState, { _tag: 'ClearOpenIntent' })).toBe(closedState)
  })
})

describe('filterCommandPaletteGroups', () => {
  it('preserves context matches when there is no stronger title match', () => {
    const group: CommandPaletteGroup = {
      value: 'projects-search',
      label: 'Projects',
      items: [
        {
          kind: 'action',
          value: 'project:context-only',
          searchTerms: ['Fix navbar spacing', 'Project'],
          title: 'Fix navbar spacing',
          description: 'Project',
          icon: null,
          run: async () => undefined
        }
      ]
    }

    const groups = filterCommandPaletteGroups({
      activeGroups: [group],
      query: 'project',
      isInSubmenu: false,
      projectSearchItems: []
    })

    expect(groups).toHaveLength(1)
    expect(groups[0]?.items.map((item) => item.value)).toEqual(['project:context-only'])
  })

  it('ranks an order-independent setting title match above a split context match', () => {
    const settingsSearchItems = [
      {
        kind: 'action' as const,
        value: 'setting:context-match',
        searchTerms: ['Pairing settings', 'remote backend'],
        title: 'Context match',
        icon: null,
        run: async () => undefined
      },
      {
        kind: 'action' as const,
        value: 'setting:remote-pairing',
        searchTerms: ['Remote pairing', 'connections'],
        title: 'Remote pairing',
        icon: null,
        run: async () => undefined
      }
    ]

    const groups = filterCommandPaletteGroups({
      activeGroups: [],
      query: 'pairing remote',
      isInSubmenu: false,
      projectSearchItems: [],
      settingsSearchItems
    })

    expect(groups).toHaveLength(1)
    expect(groups[0]?.value).toBe('settings-search')
    expect(groups[0]?.items.map((item) => item.value)).toEqual([
      'setting:remote-pairing',
      'setting:context-match'
    ])
  })

  it('keeps accent-insensitive setting results', () => {
    const groups = filterCommandPaletteGroups({
      activeGroups: [],
      query: 'thè\u{1ab0}mes',
      isInSubmenu: false,
      projectSearchItems: [],
      settingsSearchItems: [
        {
          kind: 'action',
          value: 'setting:theme',
          searchTerms: ['Themes', 'Appearance'],
          title: 'Themes',
          icon: null,
          run: async () => undefined
        }
      ]
    })

    expect(groups[0]?.items.map((item) => item.value)).toEqual(['setting:theme'])
  })

  it('normalizes case independently of the host locale', () => {
    const toLocaleLowerCase = String.prototype.toLocaleLowerCase
    const localeLowerCase = vi
      .spyOn(String.prototype, 'toLocaleLowerCase')
      .mockImplementation(function (this: string) {
        return toLocaleLowerCase.call(this, 'tr')
      })
    try {
      const groups = filterCommandPaletteGroups({
        activeGroups: [],
        query: 'GIT',
        isInSubmenu: false,
        projectSearchItems: [],
        settingsSearchItems: [
          {
            kind: 'action',
            value: 'setting:version-control',
            title: 'Version control',
            searchTerms: ['git'],
            icon: null,
            run: async () => undefined
          }
        ]
      })
      expect(groups.flatMap((group) => group.items.map((item) => item.value))).toEqual([
        'setting:version-control'
      ])
    } finally {
      localeLowerCase.mockRestore()
    }
  })

  it('sorts secondary settings results after other matches', () => {
    const item = (value: string, title: string, secondary?: boolean): CommandPaletteActionItem =>
      ({
        kind: 'action',
        value,
        title,
        searchTerms: [title, 'General'],
        icon: null,
        run: async () => undefined,
        ...(secondary ? { secondary } : {})
      }) satisfies CommandPaletteActionItem
    const [group] = filterCommandPaletteGroups({
      activeGroups: [],
      query: 'model',
      isInSubmenu: false,
      projectSearchItems: [],
      settingsSearchItems: [
        item('setting:keybinding-modelPicker.toggle', 'Model Picker: Toggle', true),
        item('setting:default-model', 'Default model')
      ]
    })
    expect(group?.items.map((entry) => entry.value)).toEqual([
      'setting:default-model',
      'setting:keybinding-modelPicker.toggle'
    ])
  })

  it('restricts a ">" query to actions and searches only the submenu groups', () => {
    const action = (value: string, terms: string[]): CommandPaletteActionItem => ({
      kind: 'action',
      value,
      searchTerms: terms,
      title: value,
      icon: null,
      run: async () => undefined
    })
    const activeGroups: CommandPaletteGroup[] = [
      { value: 'actions', label: 'Actions', items: [action('open-settings', ['Open settings'])] }
    ]
    const projectSearchItems = [action('project:settings-app', ['settings-app'])]

    expect(
      filterCommandPaletteGroups({
        activeGroups,
        query: '>',
        isInSubmenu: false,
        projectSearchItems
      })
    ).toEqual(activeGroups)
    expect(
      filterCommandPaletteGroups({
        activeGroups,
        query: '>settings',
        isInSubmenu: false,
        projectSearchItems
      }).map((group) => group.value)
    ).toEqual(['actions'])
    expect(
      filterCommandPaletteGroups({
        activeGroups,
        query: 'settings',
        isInSubmenu: false,
        projectSearchItems
      }).map((group) => group.value)
    ).toEqual(['actions', 'projects-search'])
    expect(
      filterCommandPaletteGroups({
        activeGroups,
        query: 'settings',
        isInSubmenu: true,
        projectSearchItems
      }).map((group) => group.value)
    ).toEqual(['actions'])
  })
})

describe('virtualized command palette rows', () => {
  const action = (value: string, disabled = false): CommandPaletteActionItem => ({
    kind: 'action',
    value,
    searchTerms: [],
    title: value,
    icon: null,
    ...(disabled ? { disabled } : {}),
    run: async () => {}
  })
  const groups: CommandPaletteGroup[] = [
    { value: 'actions', label: 'Actions', items: [action('new-thread'), action('offline', true)] },
    { value: 'threads', label: 'Threads', items: [action('thread-a'), action('thread-b')] }
  ]

  it('keeps group order and headings while indexing only enabled items', () => {
    const { rows, itemValues, rowIndexByItemIndex } = buildCommandPaletteRows(groups)

    expect(rows.map((row) => (row.kind === 'label' ? `# ${row.label}` : row.key))).toEqual([
      '# Actions',
      'actions:new-thread',
      'actions:offline',
      '# Threads',
      'threads:thread-a',
      'threads:thread-b'
    ])
    expect(itemValues).toEqual(['new-thread', 'thread-a', 'thread-b'])
    expect(rowIndexByItemIndex).toEqual([1, 4, 5])
    expect(rows.flatMap((row) => (row.kind === 'item' ? [row.itemIndex] : []))).toEqual([
      0,
      null,
      1,
      2
    ])
  })

  it('resolves Enter to the highlighted item without needing its row mounted', () => {
    expect(findHighlightedCommandPaletteItem(groups, 'thread-b')?.value).toBe('thread-b')
    expect(findHighlightedCommandPaletteItem(groups, 'offline')).toBeNull()
    expect(findHighlightedCommandPaletteItem(groups, null)).toBeNull()
  })
})

describe('palette view model', () => {
  it('derives the mode and placeholder from the current view', () => {
    expect(getCommandPaletteMode({ currentView: null })).toBe('root')
    expect(getCommandPaletteMode({ currentView: { addonIcon: null, groups: [] } })).toBe('submenu')
    expect(getCommandPaletteInputPlaceholder('root')).toBe('Search commands and projects...')
    expect(getCommandPaletteInputPlaceholder('submenu')).toBe('Search...')
  })

  it('builds root groups and drops empty ones', () => {
    const action: CommandPaletteActionItem = {
      kind: 'action',
      value: 'action:open-settings',
      searchTerms: ['settings'],
      title: 'Open settings',
      icon: null,
      run: async () => undefined
    }
    expect(buildRootGroups({ actionItems: [action], projectItems: [] })).toEqual([
      { value: 'actions', label: 'Actions', items: [action] }
    ])
    expect(buildRootGroups({ actionItems: [], projectItems: [] })).toEqual([])
  })
})
