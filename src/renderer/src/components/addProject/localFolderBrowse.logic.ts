/**
 * View model for the add-project "Local folder" browser in the command
 * palette: the starting path, the default highlighted row, what Enter and
 * the primary modifier + Enter do, the submit button and footer labels,
 * where the native picker opens, and the client-side checks before a path is
 * sent to the main process. A typed folder that does not exist is never
 * created: adding it fails with "Folder does not exist" (only "New project"
 * creates folders). The "New project" parent-folder step reuses this browser.
 * The React wiring lives in `CommandPalette.tsx`.
 */
import type { FilesystemBrowseEntry } from '@shared/contracts'
import {
  ensureBrowseDirectoryPath,
  hasTrailingPathSeparator,
  isExplicitRelativeProjectPath,
  isUnsupportedWindowsProjectPath,
  resolveProjectPathForDispatch
} from '@shared/projectPaths'

/** Upstream's default when no add-project base directory is configured. */
export const DEFAULT_ADD_PROJECT_BASE_DIRECTORY = '~/'

/** The path the browser starts on: the base directory with a trailing separator. */
export function getAddProjectInitialQuery(baseDirectory?: string | null): string {
  const trimmed = baseDirectory?.trim() ?? ''
  return trimmed.length === 0
    ? DEFAULT_ADD_PROJECT_BASE_DIRECTORY
    : ensureBrowseDirectoryPath(trimmed)
}

/**
 * The typed path to add. With a trailing separator ("~/projects/foo/") it is
 * the listed directory itself; otherwise the user typed a leaf, so an exactly
 * matching entry wins and the raw query is the fallback (which, when it does
 * not exist, the main process rejects).
 */
export function resolveAddProjectPath(input: {
  readonly query: string
  readonly browseParentPath: string | null
  readonly exactEntry: FilesystemBrowseEntry | null
}): string {
  return hasTrailingPathSeparator(input.query)
    ? (input.browseParentPath ?? input.query.trim())
    : (input.exactEntry?.fullPath ?? input.query.trim())
}

/** Palette item value of the `..` row. */
export const BROWSE_UP_VALUE = 'browse:up'

/** Palette item value of a listed folder row. */
export function browseEntryValue(entry: Pick<FilesystemBrowseEntry, 'fullPath'>): string {
  return `browse:${entry.fullPath}`
}

export type BrowseHighlightedRow =
  | { readonly kind: 'folder'; readonly entry: FilesystemBrowseEntry }
  | { readonly kind: 'up' }
  | null

/**
 * The row Enter acts on: the tracked highlight while it is still listed,
 * otherwise the first (best-matching) folder. `..` is never the default.
 */
export function resolveBrowseHighlightedRow(input: {
  /** The listed folders, best match first. */
  readonly entries: ReadonlyArray<FilesystemBrowseEntry>
  readonly showsParentEntry: boolean
  readonly highlightedValue: string | null
}): BrowseHighlightedRow {
  if (input.highlightedValue === BROWSE_UP_VALUE && input.showsParentEntry) {
    return { kind: 'up' }
  }
  const highlighted = input.entries.find(
    (entry) => browseEntryValue(entry) === input.highlightedValue
  )
  const entry = highlighted ?? input.entries[0]
  return entry ? { kind: 'folder', entry } : null
}

/**
 * What the primary modifier + Enter (and the input's Add button) adds: after
 * a trailing separator the listed directory; with a typed leaf, the folder
 * named exactly like it (even when fuzzy ranking highlights another), else
 * the highlighted folder, else the typed path.
 */
export function resolveBrowseAddPath(input: {
  readonly query: string
  readonly highlightedRow: BrowseHighlightedRow
  readonly exactEntry: FilesystemBrowseEntry | null
  readonly typedPath: string
}): string {
  if (hasTrailingPathSeparator(input.query)) return input.typedPath
  if (input.exactEntry) return input.exactEntry.fullPath
  return input.highlightedRow?.kind === 'folder'
    ? input.highlightedRow.entry.fullPath
    : input.typedPath
}

export type LocalFolderKeyAction =
  | { readonly kind: 'none' }
  | { readonly kind: 'open'; readonly name: string }
  | { readonly kind: 'up' }
  | { readonly kind: 'add'; readonly path: string }

/**
 * Enter opens the highlighted row (a folder navigates into it, `..` goes up);
 * the primary modifier + Enter adds a project (see `resolveBrowseAddPath`).
 * `null` means the key is not Enter and the palette handles it as usual;
 * `none` means Enter is consumed without an action.
 */
export function resolveLocalFolderKeyAction(input: {
  readonly key: string
  /** Cmd on macOS, Ctrl elsewhere. */
  readonly primaryModifier: boolean
  /** Any other modifier (Shift, Alt, or the non-primary Cmd/Ctrl). */
  readonly otherModifier: boolean
  readonly canSubmitBrowsePath: boolean
  readonly query: string
  readonly highlightedRow: BrowseHighlightedRow
  readonly exactEntry: FilesystemBrowseEntry | null
  readonly typedPath: string
}): LocalFolderKeyAction | null {
  if (input.key !== 'Enter') return null
  if (input.otherModifier) return { kind: 'none' }
  if (input.primaryModifier) {
    return input.canSubmitBrowsePath
      ? { kind: 'add', path: resolveBrowseAddPath(input) }
      : { kind: 'none' }
  }
  if (input.highlightedRow === null) return { kind: 'none' }
  return input.highlightedRow.kind === 'up'
    ? { kind: 'up' }
    : { kind: 'open', name: input.highlightedRow.entry.name }
}

export function getBrowseSubmitState(input: {
  readonly isBrowsing: boolean
  readonly relativePathNeedsActiveProject: boolean
  readonly isBrowsePending: boolean
  readonly query: string
  readonly highlightedRowKind: 'folder' | 'up' | null
  /** Whether the listed directory exists (its listing loaded). */
  readonly hasBrowseResult: boolean
  readonly hasExactEntry: boolean
  readonly isMac: boolean
}): {
  readonly canSubmitBrowsePath: boolean
  /** The path the modifier + Enter adds does not exist; adding it fails. */
  readonly isMissingPath: boolean
  readonly addShortcutLabel: string
  /** The footer's Enter hint; `undefined` hides it (Enter has nothing to open). */
  readonly footerActionLabel: 'Select' | 'Open' | undefined
  /** The footer's modifier + Enter hint; `undefined` hides it. */
  readonly footerAddLabel: 'Add as project' | undefined
} {
  const canSubmitBrowsePath = input.isBrowsing && !input.relativePathNeedsActiveProject
  const isMissingPath =
    canSubmitBrowsePath &&
    !input.isBrowsePending &&
    input.query.trim().length > 0 &&
    (hasTrailingPathSeparator(input.query)
      ? !input.hasBrowseResult
      : input.highlightedRowKind !== 'folder' && !input.hasExactEntry)
  const submitModifierLabel = input.isMac ? '\u2318' : 'Ctrl'
  return {
    canSubmitBrowsePath,
    isMissingPath,
    addShortcutLabel: `${submitModifierLabel} Enter`,
    footerActionLabel: !input.isBrowsing
      ? 'Select'
      : input.highlightedRowKind !== null
        ? 'Open'
        : undefined,
    footerAddLabel: canSubmitBrowsePath ? 'Add as project' : undefined
  }
}

/** Where "Open in Finder" starts: the directory being browsed. */
export function getFileManagerInitialPath(input: {
  readonly query: string
  readonly browseParentPath: string | null
  readonly browseDirectoryPath: string
  readonly currentProjectCwd: string | null
}): string | undefined {
  const trimmedQuery = input.query.trim()
  if (trimmedQuery.length === 0) {
    return undefined
  }
  const initialPath = hasTrailingPathSeparator(input.query)
    ? (input.browseParentPath ?? trimmedQuery)
    : input.browseDirectoryPath || trimmedQuery
  const resolvedPath = resolveProjectPathForDispatch(initialPath, input.currentProjectCwd)
  return resolvedPath.length > 0 ? resolvedPath : undefined
}

/**
 * Client-side checks before adding: Windows paths only on Windows, relative
 * paths only against the current project. `error: null` means "nothing to add".
 */
export function checkAddProjectPath(
  rawPath: string,
  context: { readonly platform: string; readonly currentProjectCwd: string | null }
):
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly error: string | null } {
  const trimmed = rawPath.trim()
  if (isUnsupportedWindowsProjectPath(trimmed, context.platform)) {
    return { ok: false, error: 'Windows-style paths are only supported on Windows.' }
  }
  if (isExplicitRelativeProjectPath(trimmed) && !context.currentProjectCwd) {
    return { ok: false, error: 'Relative paths require an active project.' }
  }
  const path = resolveProjectPathForDispatch(trimmed, context.currentProjectCwd)
  return path.length === 0 ? { ok: false, error: null } : { ok: true, path }
}
