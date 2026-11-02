/**
 * The project's files for the right panel's All files tab: the list git
 * would show (tracked plus untracked, not ignored) and one file's contents,
 * read only.
 *
 * The renderer names a project and, for a read, a path relative to the
 * project's folder. Main resolves the folder and refuses any path that leads
 * outside it, through `..`, an absolute path or a symbolic link. Answers
 * follow the `{ ok: true, … } | { ok: false, error }` convention.
 */
import type { LocalChangesError } from './localChanges'

/** More files than this are cut off, so a huge repository never floods the panel. */
export const MAX_PROJECT_FILES = 20_000
/** Files larger than this show a notice instead of their contents. */
export const MAX_PROJECT_FILE_BYTES = 1024 * 1024
export const MAX_PROJECT_FILE_PATH_LENGTH = 4096
const MAX_PROJECT_ID_LENGTH = 256

export interface ProjectFilesInput {
  readonly projectId: string
}

export interface ProjectFiles {
  /** Relative to the project's folder, with `/` separators, sorted. */
  readonly files: readonly string[]
  /** Whether the list stops at `MAX_PROJECT_FILES`. */
  readonly truncated: boolean
}

/** The list needs git, so it fails the same typed ways as the local changes. */
export type ProjectFilesResponse =
  | ({ readonly ok: true; readonly fetchedAt: string } & ProjectFiles)
  | { readonly ok: false; readonly error: LocalChangesError }

export interface ProjectFileInput {
  readonly projectId: string
  /** Relative to the project's folder. */
  readonly path: string
}

export type ProjectFileContent =
  | { readonly kind: 'text'; readonly text: string }
  /** A NUL byte in the first 8000 bytes, git's own heuristic. */
  | { readonly kind: 'binary' }
  | { readonly kind: 'too_large'; readonly limit: number }

export type ProjectFileErrorKind =
  | 'project_not_found'
  /** The path leads outside the project's folder; nothing was read. */
  | 'outside_workspace'
  | 'not_found'
  /** A folder, socket or other entry that is not a regular file. */
  | 'not_a_file'
  | 'failed'

export interface ProjectFileError {
  readonly kind: ProjectFileErrorKind
  readonly message: string
}

export type ProjectFileResponse =
  | {
      readonly ok: true
      readonly path: string
      /** In bytes. */
      readonly size: number
      readonly content: ProjectFileContent
      readonly fetchedAt: string
    }
  | { readonly ok: false; readonly error: ProjectFileError }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isProjectId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PROJECT_ID_LENGTH
}

/** The renderer's input, reduced to the project id; anything else is dropped. */
export function decodeProjectFilesInput(value: unknown): ProjectFilesInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  return { projectId: value.projectId }
}

/**
 * The project id and a path of a sane shape. Whether the path stays inside
 * the project's folder is main's check against the disk, not this one's.
 */
export function decodeProjectFileInput(value: unknown): ProjectFileInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  const { path } = value
  if (
    typeof path !== 'string' ||
    path.length === 0 ||
    path.length > MAX_PROJECT_FILE_PATH_LENGTH ||
    path.includes('\0')
  ) {
    return null
  }
  return { projectId: value.projectId, path }
}
