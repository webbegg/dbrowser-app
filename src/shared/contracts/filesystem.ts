// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Filesystem browse contract: the add-project folder browser asks the main
 * process for the child directories of a typed path.
 */

export interface FilesystemBrowseInput {
  /** A typed path: absolute, `~`-prefixed, or relative to `cwd`. */
  readonly partialPath: string
  /** Base for explicit relative paths (`./`, `../`); the current project's root. */
  readonly cwd?: string
}

export interface FilesystemBrowseEntry {
  readonly name: string
  readonly fullPath: string
}

export interface FilesystemBrowseResult {
  /** The directory that was listed. */
  readonly parentPath: string
  /** Child directories (never files), sorted by name. */
  readonly entries: ReadonlyArray<FilesystemBrowseEntry>
}

export interface PickFolderOptions {
  /** Where the native picker starts; `~` is expanded. */
  readonly initialPath?: string
}
