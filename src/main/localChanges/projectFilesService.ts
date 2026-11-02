/**
 * A project's files for the right panel's All files tab: the list git would
 * show (tracked plus untracked files that are not ignored, without deleted
 * ones), and one file's contents, read only, which `projectFileReader.ts`
 * confines to the project's folder.
 *
 * The list runs git hardened in the project's folder (`openProjectGit`), so
 * it fails the same typed ways as the local changes.
 */
import type { Project } from '@shared/contracts'
import {
  MAX_PROJECT_FILES,
  type ProjectFileInput,
  type ProjectFileResponse,
  type ProjectFilesInput,
  type ProjectFilesResponse
} from '@shared/contracts/projectFiles'
import type { RunCommand } from '../providers/runCommand'
import { openProjectGit, ProjectGitFailure, type ProjectGit } from '../git/projectGit'
import { readProjectFile } from './projectFileReader'

const GIT_TIMEOUT_MS = 15_000
/** A large repository's listing can pass the runner's default cap. */
const LISTING_MAX_OUTPUT_CHARS = 32 * 1024 * 1024
const PROJECT_NOT_FOUND = {
  kind: 'project_not_found',
  message: 'The project no longer exists.'
} as const

/** A failure nothing typed it as (the project lookup, an unexpected throw). */
function unexpectedFailure(cause: unknown, fallback: string): { kind: 'failed'; message: string } {
  return { kind: 'failed', message: cause instanceof Error ? cause.message : fallback }
}

export interface ProjectFilesService {
  /** The project's files: tracked plus untracked, not ignored, sorted. */
  files(input: ProjectFilesInput): Promise<ProjectFilesResponse>
  /** One file's contents, read only; a path leading outside the project is refused. */
  readFile(input: ProjectFileInput): Promise<ProjectFileResponse>
}

export interface ProjectFilesServiceOptions {
  readonly runCommand: RunCommand
  readonly env: () => NodeJS.ProcessEnv
  /** Main's project lookup: the renderer names a project, never a path. */
  readonly getProject: (projectId: string) => Promise<Project | null>
  /** Settles once PATH is repaired from the login shell; git waits for it. */
  readonly ready?: Promise<unknown>
  readonly now?: () => Date
}

/** Tracked files still on disk plus untracked ones git does not ignore, once each. */
async function listFiles(git: ProjectGit): Promise<{ files: string[]; truncated: boolean }> {
  const listing = { maxOutputChars: LISTING_MAX_OUTPUT_CHARS }
  const [present, deleted] = await Promise.all([
    git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], listing),
    git(['ls-files', '--deleted', '-z'], listing)
  ])
  for (const output of [present, deleted]) {
    if (output.code !== 0) {
      throw new ProjectGitFailure('failed', output.stderr.trim() || 'Git could not list the files.')
    }
  }
  const gone = new Set(deleted.stdout.split('\0'))
  const files = [...new Set(present.stdout.split('\0'))]
    .filter((path) => path.length > 0 && !gone.has(path))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return {
    files: files.slice(0, MAX_PROJECT_FILES),
    truncated: files.length > MAX_PROJECT_FILES
  }
}

export function createProjectFilesService(
  options: ProjectFilesServiceOptions
): ProjectFilesService {
  const now = options.now ?? ((): Date => new Date())

  return {
    files: async (input) => {
      try {
        const project = await options.getProject(input.projectId)
        if (project === null) return { ok: false, error: PROJECT_NOT_FOUND }
        const git = await openProjectGit(
          { ...options, timeoutMs: GIT_TIMEOUT_MS },
          project.workspaceRoot
        )
        return { ok: true, ...(await listFiles(git)), fetchedAt: now().toISOString() }
      } catch (cause) {
        if (cause instanceof ProjectGitFailure) {
          return { ok: false, error: { kind: cause.kind, message: cause.message } }
        }
        return { ok: false, error: unexpectedFailure(cause, 'Could not list the files.') }
      }
    },
    readFile: async (input) => {
      try {
        const project = await options.getProject(input.projectId)
        if (project === null) return { ok: false, error: PROJECT_NOT_FOUND }
        return await readProjectFile(project.workspaceRoot, input.path, now)
      } catch (cause) {
        return { ok: false, error: unexpectedFailure(cause, 'Could not read the file.') }
      }
    }
  }
}
