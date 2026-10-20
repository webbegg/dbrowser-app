// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Client-side browse model for the add-project folder browser: splits the
 * typed query into the directory to list and the leaf being typed, fuzzy-ranks
 * the listed directories by that leaf, and guards navigation against stale loads.
 */
import type { FilesystemBrowseEntry } from './contracts/filesystem'
import { fuzzyRank } from './fuzzy/fuzzyRank'
import {
  canNavigateUp,
  getBrowseDirectoryPath,
  getBrowseLeafPathSegment,
  getBrowseParentPath,
  hasTrailingPathSeparator,
  isFilesystemBrowseQuery
} from './projectPaths'

export function getFilesystemBrowsePath(
  query: string,
  platform = '',
  enabled = true
): {
  isBrowsing: boolean
  directoryPath: string
  filterQuery: string
  parentPath: string | null
  canBrowseUp: boolean
} {
  const isBrowsing = enabled && isFilesystemBrowseQuery(query, platform)
  const directoryPath = isBrowsing ? getBrowseDirectoryPath(query) : ''
  const filterQuery =
    isBrowsing && !hasTrailingPathSeparator(query) ? getBrowseLeafPathSegment(query) : ''
  const parentPath = isBrowsing ? getBrowseParentPath(directoryPath) : null

  return {
    isBrowsing,
    directoryPath,
    filterQuery,
    parentPath,
    canBrowseUp: isBrowsing && canNavigateUp(directoryPath)
  }
}

/**
 * dbrowser change: fuzzy-ranks the listed directories by the typed leaf
 * (fzf-style, best match first) instead of a name-prefix filter, and reports
 * the matched character positions per entry (keyed by `fullPath`).
 * Hidden directories are listed only while the leaf starts with `.`.
 */
export function filterFilesystemBrowseEntries(
  entries: ReadonlyArray<FilesystemBrowseEntry>,
  query: string
): {
  visibleEntries: FilesystemBrowseEntry[]
  exactEntry: FilesystemBrowseEntry | null
  matchPositions: ReadonlyMap<string, ReadonlyArray<number>>
} {
  const showHidden = query.startsWith('.')
  const candidates = showHidden ? entries : entries.filter((entry) => !entry.name.startsWith('.'))
  const matches = fuzzyRank(candidates, query, {
    selector: (entry) => entry.name,
    pathMode: true
  })
  const visibleEntries = matches.map((match) => match.item)
  const matchPositions = new Map<string, ReadonlyArray<number>>()
  for (const match of matches) {
    if (match.positions.length > 0) matchPositions.set(match.item.fullPath, match.positions)
  }
  const exactEntry =
    query.length > 0 ? (visibleEntries.find((entry) => entry.name === query) ?? null) : null

  return { visibleEntries, exactEntry, matchPositions }
}

/**
 * A generation counter: `run(load, commit)` commits only when no newer
 * navigation (or `invalidate`) happened while `load` was pending, so fast
 * typing or clicking never shows a stale directory.
 */
export function createBrowseNavigationCoordinator(): {
  invalidate: () => void
  run: (load: () => Promise<void>, commit: () => void) => Promise<boolean>
} {
  let generation = 0

  return {
    invalidate: () => {
      generation += 1
    },
    run: async (load, commit) => {
      const navigationGeneration = ++generation
      await load()
      if (navigationGeneration !== generation) {
        return false
      }
      commit()
      return true
    }
  }
}
