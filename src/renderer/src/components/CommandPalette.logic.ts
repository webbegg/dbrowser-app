// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Command palette view model: open state, items, groups, view stack entries,
 * rows, filtering and the folder-browse groups. Upstream thread, file-picker
 * and content-search pieces are not ported; projects take the place of
 * threads. dbrowser change: filtering is fzf-style fuzzy ranking (see
 * `@shared/fuzzy/fuzzyRank`) instead of the upstream all-words substring
 * match, matched title characters are reported for highlighting, and the
 * browse `..` row sits after the folders and hides while filtering.
 */
import type { ReactNode } from 'react'

import type { FilesystemBrowseEntry } from '@shared/contracts/filesystem'
import { filterFilesystemBrowseEntries } from '@shared/filesystemBrowse'
import { fuzzyRankFields } from '@shared/fuzzy/fuzzyRank'
import type { KeybindingCommand } from '@shared/keybindings'
import { BROWSE_UP_VALUE, browseEntryValue } from './addProject/localFolderBrowse.logic'

export const ITEM_ICON_CLASS = 'size-4 text-icon-muted'
export const ADDON_ICON_CLASS = 'size-4'

/**
 * End padding that keeps typed text clear of the browse submit button over the
 * input. dbrowser change: the wide case fits "Create project here" (New
 * project) instead of upstream's "Create & Add".
 */
export function browseInputEndPaddingClass(input: { readonly wideSubmitLabel: boolean }): string {
  return input.wideSubmitLabel
    ? '*:data-[slot=autocomplete-input]:pe-52!'
    : '*:data-[slot=autocomplete-input]:pe-30!'
}

export type CommandPaletteOpenIntent =
  { readonly kind: 'add-project' } | { readonly kind: 'search'; readonly query: string }

export interface CommandPaletteUiState {
  readonly open: boolean
  readonly openIntent: CommandPaletteOpenIntent | null
}

export type CommandPaletteUiAction =
  | { readonly _tag: 'SetOpen'; readonly open: boolean }
  | { readonly _tag: 'Toggle' }
  | { readonly _tag: 'OpenSearch'; readonly query: string }
  | { readonly _tag: 'OpenAddProject' }
  | { readonly _tag: 'ClearOpenIntent' }

export function reduceCommandPaletteUiState(
  state: CommandPaletteUiState,
  action: CommandPaletteUiAction
): CommandPaletteUiState {
  switch (action._tag) {
    case 'SetOpen':
      return action.open
        ? { open: true, openIntent: state.openIntent }
        : { open: false, openIntent: null }
    case 'Toggle':
      return state.open ? { open: false, openIntent: null } : { open: true, openIntent: null }
    case 'OpenSearch':
      return { open: true, openIntent: { kind: 'search', query: action.query } }
    case 'OpenAddProject':
      return { open: true, openIntent: { kind: 'add-project' } }
    case 'ClearOpenIntent':
      return state.openIntent ? { ...state, openIntent: null } : state
  }
}

export interface CommandPaletteItem {
  readonly kind: 'action' | 'submenu'
  readonly value: string
  readonly searchTerms: ReadonlyArray<string>
  readonly title: ReactNode
  readonly description?: ReactNode
  readonly timestamp?: string
  readonly searchRecency?: number
  readonly icon: ReactNode
  readonly disabled?: boolean
  /** Optional content rendered inline before the title text. */
  readonly titleLeadingContent?: ReactNode
  /** Optional content rendered inline after the title text (before the timestamp). */
  readonly titleTrailingContent?: ReactNode
  readonly shortcutCommand?: KeybindingCommand
  /** Sorts after every other match in its group. */
  readonly secondary?: boolean
  /** Code point indices of the title characters the query matched (string titles only). */
  readonly titleMatchPositions?: ReadonlyArray<number>
}

export interface CommandPaletteActionItem extends CommandPaletteItem {
  readonly kind: 'action'
  readonly keepOpen?: boolean
  readonly run: () => Promise<void>
}

export interface CommandPaletteSubmenuItem extends CommandPaletteItem {
  readonly kind: 'submenu'
  readonly addonIcon: ReactNode
  readonly groups: ReadonlyArray<CommandPaletteGroup>
  readonly initialQuery?: string
}

export interface CommandPaletteGroup {
  readonly value: string
  readonly label: string
  readonly items: ReadonlyArray<CommandPaletteActionItem | CommandPaletteSubmenuItem>
}

export interface CommandPaletteView {
  readonly addonIcon: ReactNode
  readonly groups: ReadonlyArray<CommandPaletteGroup>
  readonly initialQuery?: string
}

export type CommandPaletteRow =
  | {
      readonly kind: 'label'
      readonly key: string
      readonly label: string
      readonly first: boolean
    }
  | {
      readonly kind: 'item'
      readonly key: string
      readonly item: CommandPaletteActionItem | CommandPaletteSubmenuItem
      /** Position among enabled items, or null for disabled rows the keyboard skips. */
      readonly itemIndex: number | null
    }

/**
 * Flattens groups into rows. `itemValues` is the highlightable item order the
 * keyboard navigates; `rowIndexByItemIndex` maps a highlight back to its row.
 */
export function buildCommandPaletteRows(groups: ReadonlyArray<CommandPaletteGroup>): {
  rows: CommandPaletteRow[]
  itemValues: string[]
  rowIndexByItemIndex: number[]
} {
  const rows: CommandPaletteRow[] = []
  const itemValues: string[] = []
  const rowIndexByItemIndex: number[] = []
  for (const group of groups) {
    if (group.label) {
      rows.push({
        kind: 'label',
        key: `group:${group.value}`,
        label: group.label,
        first: rows.length === 0
      })
    }
    for (const item of group.items) {
      const itemIndex = item.disabled ? null : itemValues.length
      if (itemIndex !== null) {
        itemValues.push(item.value)
        rowIndexByItemIndex.push(rows.length)
      }
      rows.push({ kind: 'item', key: `${group.value}:${item.value}`, item, itemIndex })
    }
  }
  return { rows, itemValues, rowIndexByItemIndex }
}

/** The enabled item Enter should run for a highlight, whether or not its row is mounted. */
export function findHighlightedCommandPaletteItem(
  groups: ReadonlyArray<CommandPaletteGroup>,
  highlightedItemValue: string | null
): CommandPaletteActionItem | CommandPaletteSubmenuItem | null {
  if (highlightedItemValue === null) return null
  for (const group of groups) {
    for (const item of group.items) {
      if (item.value === highlightedItemValue && !item.disabled) return item
    }
  }
  return null
}

export type CommandPaletteMode = 'root' | 'root-browse' | 'submenu' | 'submenu-browse'

type PaletteItem = CommandPaletteActionItem | CommandPaletteSubmenuItem

/** The title text when it is plain text, else the first search term. */
function paletteItemLabel(item: PaletteItem): string {
  return typeof item.title === 'string' ? item.title : (item.searchTerms[0] ?? '')
}

function paletteItemFields(item: PaletteItem): ReadonlyArray<string> {
  const label = paletteItemLabel(item)
  return [label, ...item.searchTerms.filter((term) => term.length > 0 && term !== label)]
}

/**
 * Ranks one group's items best-first; secondary items sort last and recency
 * breaks score ties. Matched title positions are attached for highlighting.
 */
function rankPaletteItems(items: ReadonlyArray<PaletteItem>, query: string): PaletteItem[] {
  return fuzzyRankFields(items, query, { fields: paletteItemFields })
    .toSorted(
      (left, right) =>
        Number(left.item.secondary ?? false) - Number(right.item.secondary ?? false) ||
        right.score - left.score ||
        (right.item.searchRecency ?? 0) - (left.item.searchRecency ?? 0)
    )
    .map(({ item, positions }) =>
      typeof item.title === 'string' && positions.length > 0
        ? { ...item, titleMatchPositions: positions }
        : item
    )
}

export function filterCommandPaletteGroups(input: {
  activeGroups: ReadonlyArray<CommandPaletteGroup>
  query: string
  isInSubmenu: boolean
  projectSearchItems: ReadonlyArray<CommandPaletteActionItem>
  settingsSearchItems?: ReadonlyArray<CommandPaletteActionItem>
}): CommandPaletteGroup[] {
  const isActionsFilter = input.query.startsWith('>')
  const searchQuery = (isActionsFilter ? input.query.slice(1) : input.query).trim()

  if (searchQuery.length === 0) {
    if (isActionsFilter) {
      return input.activeGroups.filter((group) => group.value === 'actions')
    }
    return [...input.activeGroups]
  }

  let baseGroups = [...input.activeGroups]
  if (isActionsFilter) {
    baseGroups = baseGroups.filter((group) => group.value === 'actions')
  } else if (!input.isInSubmenu) {
    // Searching lists every project under "Projects", so the root shortlist steps aside.
    baseGroups = baseGroups.filter((group) => group.value !== 'projects')
  }

  const searchableGroups = [...baseGroups]
  if (!input.isInSubmenu && !isActionsFilter) {
    if (input.projectSearchItems.length > 0) {
      searchableGroups.push({
        value: 'projects-search',
        label: 'Projects',
        items: input.projectSearchItems
      })
    }
    if (input.settingsSearchItems && input.settingsSearchItems.length > 0) {
      searchableGroups.push({
        value: 'settings-search',
        label: 'Settings',
        items: input.settingsSearchItems
      })
    }
  }

  // Groups keep their order; items within a group are ranked best-first.
  return searchableGroups.flatMap((group) => {
    const items = rankPaletteItems(group.items, searchQuery)
    return items.length === 0 ? [] : [{ value: group.value, label: group.label, items }]
  })
}

export function buildBrowseGroups(input: {
  browseEntries: ReadonlyArray<FilesystemBrowseEntry>
  browseQuery: string
  /** The typed leaf; `..` is listed only while it is empty. */
  filterQuery: string
  matchPositions?: ReadonlyMap<string, ReadonlyArray<number>>
  canBrowseUp: boolean
  upIcon: ReactNode
  directoryIcon: ReactNode
  browseUp: () => void | Promise<void>
  browseTo: (name: string) => void | Promise<void>
}): CommandPaletteGroup[] {
  const items: CommandPaletteActionItem[] = []

  for (const entry of input.browseEntries) {
    const positions = input.matchPositions?.get(entry.fullPath)
    items.push({
      kind: 'action',
      value: browseEntryValue(entry),
      searchTerms: [input.browseQuery, entry.fullPath, entry.name],
      title: entry.name,
      ...(positions && positions.length > 0 ? { titleMatchPositions: positions } : {}),
      icon: input.directoryIcon,
      keepOpen: true,
      run: async () => {
        await input.browseTo(entry.name)
      }
    })
  }

  // After the folders, so the auto-highlighted first row is always the best folder match.
  if (input.canBrowseUp && input.filterQuery.length === 0) {
    items.push({
      kind: 'action',
      value: BROWSE_UP_VALUE,
      searchTerms: [input.browseQuery, '..'],
      title: '..',
      icon: input.upIcon,
      keepOpen: true,
      run: async () => {
        await input.browseUp()
      }
    })
  }

  return [{ value: 'directories', label: 'Directories', items }]
}

/**
 * Browse filtering for a destination whose folder name stays pinned to the
 * end of the path (the clone flow): typing the pinned name keeps its sibling
 * folders visible, and an existing pinned folder still counts as exact.
 */
export function filterPinnedBrowseEntries(input: {
  browseEntries: ReadonlyArray<FilesystemBrowseEntry>
  filterQuery: string
  pinnedDirectoryName: string
  caseSensitive: boolean
}): Pick<ReturnType<typeof filterFilesystemBrowseEntries>, 'visibleEntries' | 'exactEntry'> {
  const namesMatch = (left: string, right: string): boolean =>
    input.caseSensitive ? left === right : left.toLowerCase() === right.toLowerCase()
  const visibleFilterQuery = namesMatch(input.filterQuery, input.pinnedDirectoryName)
    ? ''
    : input.filterQuery
  const { visibleEntries } = filterFilesystemBrowseEntries(input.browseEntries, visibleFilterQuery)
  const exactEntry =
    input.filterQuery.length > 0
      ? (input.browseEntries.find((entry) => namesMatch(entry.name, input.filterQuery)) ?? null)
      : null
  return { visibleEntries, exactEntry }
}

export function getCommandPaletteMode(input: {
  currentView: CommandPaletteView | null
  /** Whether the query is a filesystem path; upstream requires it, here it defaults to false. */
  isBrowsing?: boolean
}): CommandPaletteMode {
  if (input.currentView) {
    return input.isBrowsing ? 'submenu-browse' : 'submenu'
  }
  return input.isBrowsing ? 'root-browse' : 'root'
}

export function buildRootGroups(input: {
  actionItems: ReadonlyArray<CommandPaletteActionItem | CommandPaletteSubmenuItem>
  projectItems: ReadonlyArray<CommandPaletteActionItem>
}): CommandPaletteGroup[] {
  const groups: CommandPaletteGroup[] = []
  if (input.actionItems.length > 0) {
    groups.push({ value: 'actions', label: 'Actions', items: input.actionItems })
  }
  if (input.projectItems.length > 0) {
    groups.push({ value: 'projects', label: 'Projects', items: input.projectItems })
  }
  return groups
}

export function getCommandPaletteInputPlaceholder(mode: CommandPaletteMode): string {
  switch (mode) {
    case 'root':
      return 'Search commands and projects...'
    case 'root-browse':
      return 'Enter project path (e.g. ~/projects/my-app)'
    case 'submenu':
      return 'Search...'
    case 'submenu-browse':
      return 'Enter path (e.g. ~/projects/my-app)'
  }
}
