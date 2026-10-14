// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The native folder picker behind the add-project "Open in Finder" action:
 * `showOpenDialog` with `openDirectory` + `createDirectory`, resolving to the
 * picked folder or `null` when cancelled. The dialog is injected so this
 * module holds no Electron runtime import.
 */
import { join, resolve } from 'node:path'

interface OpenDialogResult {
  readonly canceled: boolean
  readonly filePaths: ReadonlyArray<string>
}

interface OpenDialogOptions {
  readonly properties: Array<'openDirectory' | 'createDirectory'>
  readonly defaultPath?: string
}

/** The subset of Electron's `dialog` the picker uses. */
export interface PickFolderDialog {
  showOpenDialog(options: OpenDialogOptions): Promise<OpenDialogResult>
  showOpenDialog(owner: never, options: OpenDialogOptions): Promise<OpenDialogResult>
}

/** Where the picker starts: the caller's `initialPath` with `~` expanded, else the OS default. */
export function resolvePickFolderDefaultPath(
  rawOptions: unknown,
  homeDirectory: string
): string | null {
  if (typeof rawOptions !== 'object' || rawOptions === null) {
    return null
  }

  const { initialPath } = rawOptions as { initialPath?: unknown }
  if (typeof initialPath !== 'string') {
    return null
  }

  const trimmedPath = initialPath.trim()
  if (trimmedPath.length === 0) {
    return null
  }

  if (trimmedPath === '~') {
    return homeDirectory
  }

  if (trimmedPath.startsWith('~/') || trimmedPath.startsWith('~\\')) {
    return join(homeDirectory, trimmedPath.slice(2))
  }

  return resolve(trimmedPath)
}

export async function pickFolder<Owner>(input: {
  readonly dialog: PickFolderDialog
  readonly owner?: Owner | null
  readonly defaultPath?: string | null
}): Promise<string | null> {
  const openDialogOptions: OpenDialogOptions = input.defaultPath
    ? { properties: ['openDirectory', 'createDirectory'], defaultPath: input.defaultPath }
    : { properties: ['openDirectory', 'createDirectory'] }
  const result = input.owner
    ? await input.dialog.showOpenDialog(input.owner as never, openDialogOptions)
    : await input.dialog.showOpenDialog(openDialogOptions)

  if (result.canceled) {
    return null
  }
  return result.filePaths[0] ?? null
}
