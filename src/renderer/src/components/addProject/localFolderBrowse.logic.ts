/**
 * View model for the add-project "Local folder" browser in the command
 * palette: the starting path, which path Enter adds, the submit button and
 * footer labels, where the native picker opens, and the client-side checks
 * before a path is sent to the main process. Mirrors the upstream palette's
 * browse-mode rules; the React wiring lives in `CommandPalette.tsx`.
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
 * The path Enter adds. With a trailing separator ("~/projects/foo/") it is
 * the listed directory itself; otherwise the user typed a leaf, so an exactly
 * matching entry wins and the raw query is the fallback (a folder to create).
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

export function getBrowseSubmitState(input: {
  readonly isBrowsing: boolean
  readonly relativePathNeedsActiveProject: boolean
  readonly isBrowsePending: boolean
  readonly query: string
  readonly hasHighlightedBrowseItem: boolean
  /** Whether the listed directory exists (its listing loaded). */
  readonly hasBrowseResult: boolean
  readonly hasExactEntry: boolean
  readonly isMac: boolean
}): {
  readonly canSubmitBrowsePath: boolean
  /** The typed folder does not exist yet; adding creates it. */
  readonly willCreateProjectPath: boolean
  readonly submitActionLabel: 'Add' | 'Create & Add'
  readonly addShortcutLabel: string
  /** `undefined` hides the footer's Enter hint (Enter submits the typed path). */
  readonly footerActionLabel: 'Select' | undefined
} {
  const canSubmitBrowsePath = input.isBrowsing && !input.relativePathNeedsActiveProject
  const willCreateProjectPath =
    canSubmitBrowsePath &&
    !input.isBrowsePending &&
    input.query.trim().length > 0 &&
    !input.hasHighlightedBrowseItem &&
    (hasTrailingPathSeparator(input.query) ? !input.hasBrowseResult : !input.hasExactEntry)
  const submitModifierLabel = input.isMac ? '⌘' : 'Ctrl'
  return {
    canSubmitBrowsePath,
    willCreateProjectPath,
    submitActionLabel: willCreateProjectPath ? 'Create & Add' : 'Add',
    addShortcutLabel: input.hasHighlightedBrowseItem ? `${submitModifierLabel} Enter` : 'Enter',
    footerActionLabel: !canSubmitBrowsePath || input.hasHighlightedBrowseItem ? 'Select' : undefined
  }
}

/**
 * Enter adds the typed path unless a folder row is highlighted, in which case
 * Enter opens that folder and the primary modifier + Enter adds the path.
 */
export function shouldSubmitBrowsePath(input: {
  readonly key: string
  readonly canSubmitBrowsePath: boolean
  readonly hasHighlightedBrowseItem: boolean
  readonly primaryModifier: boolean
}): boolean {
  return (
    input.canSubmitBrowsePath &&
    input.key === 'Enter' &&
    (!input.hasHighlightedBrowseItem || input.primaryModifier)
  )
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
