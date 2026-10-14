// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Client-side browse model for the add-project folder browser: splits the
 * typed query into the directory to list and the leaf being typed, filters the
 * listed directories by that leaf, and guards navigation against stale loads.
 */
import type { FilesystemBrowseEntry } from './contracts/filesystem'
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

export function filterFilesystemBrowseEntries(
  entries: ReadonlyArray<FilesystemBrowseEntry>,
  query: string
): {
  visibleEntries: FilesystemBrowseEntry[]
  exactEntry: FilesystemBrowseEntry | null
} {
  const lowerQuery = query.toLowerCase()
  const showHidden = query.startsWith('.')
  const visibleEntries = entries.filter(
    (entry) =>
      entry.name.toLowerCase().startsWith(lowerQuery) && (showHidden || !entry.name.startsWith('.'))
  )
  const exactEntry =
    query.length > 0 ? (visibleEntries.find((entry) => entry.name === query) ?? null) : null

  return { visibleEntries, exactEntry }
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
