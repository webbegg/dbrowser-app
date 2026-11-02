/**
 * What the All files tab shows: the project's file tree or the state that
 * explains why there is none, and, for an opened file, its text with line
 * numbers or a notice (binary, too large, refused). Every state comes from
 * main's typed answer or a call that failed.
 */
import type { LocalChangesErrorKind } from '@shared/contracts/localChanges'
import type { ProjectFileErrorKind } from '@shared/contracts/projectFiles'
import type { OpenProjectFile, ProjectFileList } from '@renderer/projectFilesStore'

export type AllFilesView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'files'; readonly notice: string | null }
  | { readonly kind: 'empty'; readonly title: string; readonly description: string }

const LIST_ERROR_TITLES: Readonly<Record<LocalChangesErrorKind, string>> = {
  not_a_repository: 'Not a git repository',
  no_default_branch: 'Could not list files',
  git_unavailable: 'Git is not available',
  timeout: 'Git took too long',
  failed: 'Could not list files',
  project_not_found: 'Could not list files'
}

const LIST_ERROR_DESCRIPTIONS: Partial<Readonly<Record<LocalChangesErrorKind, string>>> = {
  not_a_repository: 'All files lists what git tracks, plus new files it does not ignore.',
  git_unavailable: 'Install git, or make sure it is on your PATH, then come back to this tab.'
}

export function allFilesView(entry: ProjectFileList): AllFilesView {
  const { response } = entry
  if (entry.loadError !== null) {
    return { kind: 'empty', title: 'Could not list files', description: entry.loadError }
  }
  if (response === null) return { kind: 'loading' }
  if (!response.ok) {
    return {
      kind: 'empty',
      title: LIST_ERROR_TITLES[response.error.kind],
      description: LIST_ERROR_DESCRIPTIONS[response.error.kind] ?? response.error.message
    }
  }
  if (response.files.length === 0) {
    return { kind: 'empty', title: 'No files', description: 'The project folder has no files.' }
  }
  return {
    kind: 'files',
    notice: response.truncated ? `Showing the first ${response.files.length} files.` : null
  }
}

export type FileContentView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'text'; readonly text: string; readonly lineNumbers: string }
  | { readonly kind: 'notice'; readonly title: string; readonly description: string }

const READ_ERROR_TITLES: Partial<Readonly<Record<ProjectFileErrorKind, string>>> = {
  not_found: 'File not found'
}

/** `1048576` → `1 MB`. */
export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

/** One number per line; a last line ending in a newline opens no extra line. */
function lineNumbers(text: string): string {
  const lines = text.split('\n')
  const count = text.endsWith('\n') ? lines.length - 1 : lines.length
  return Array.from({ length: count }, (_, index) => String(index + 1)).join('\n')
}

export function fileContentView(file: OpenProjectFile): FileContentView {
  const { response } = file
  if (file.loadError !== null) {
    return { kind: 'notice', title: 'Cannot show this file', description: file.loadError }
  }
  if (response === null) return { kind: 'loading' }
  if (!response.ok) {
    return {
      kind: 'notice',
      title: READ_ERROR_TITLES[response.error.kind] ?? 'Cannot show this file',
      description: response.error.message
    }
  }
  const { content } = response
  switch (content.kind) {
    case 'binary':
      return {
        kind: 'notice',
        title: 'Binary file',
        description: 'This file is binary and is not shown.'
      }
    case 'too_large':
      return {
        kind: 'notice',
        title: 'File too large',
        description: `This file is over ${formatFileSize(content.limit)} and is not shown.`
      }
    case 'text':
      if (content.text.length === 0) {
        return { kind: 'notice', title: 'Empty file', description: 'This file has no content.' }
      }
      return { kind: 'text', text: content.text, lineNumbers: lineNumbers(content.text) }
  }
}
