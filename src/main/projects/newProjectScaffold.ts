// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Starts a project from just a name, in a parent folder the user picked:
 * claims `<parent>/<slug>` (adding `-2`, `-3`, ... when taken), writes a
 * README, makes it a Git repository on the user's `init.defaultBranch` (or
 * `main`) and commits "Initial commit". A failed commit (no Git identity, a
 * signing prompt) keeps the folder and comes back as a warning.
 *
 * dbrowser changes from the upstream managed-folder service: plain async
 * functions instead of an Effect service; the parent folder is chosen per
 * project (no managed projects root); no generated icon file; and a missing
 * `git` keeps the folder and README with a warning instead of failing.
 * Git always runs with arguments (no shell) and `GIT_TERMINAL_PROMPT=0`, and
 * never writes the user's Git config.
 */
import * as nodeFs from 'node:fs/promises'
import { join } from 'node:path'

import type { NewProjectWarning } from '@shared/contracts/project'
import { newProjectFolderName } from '@shared/path'
import {
  isCommandMissingError,
  runCommand as defaultRunCommand,
  type CommandOutput,
  type RunCommand
} from '../providers/runCommand'

export interface NewProjectScaffold {
  readonly workspaceRoot: string
  readonly warning: NewProjectWarning | null
}

export interface NewProjectScaffoldFileSystem {
  mkdir(path: string): Promise<unknown>
  writeFile(path: string, data: string): Promise<void>
  rm(path: string, options: { recursive: true; force: true }): Promise<void>
}

export interface ScaffoldNewProjectOptions {
  /** An existing folder, absolute and normalized. */
  readonly parentDirectory: string
  /** The project name as typed (trimmed); the folder name is its slug. */
  readonly name: string
  readonly runCommand?: RunCommand
  /** The environment git runs with; read per call so the repaired PATH is used. */
  readonly env?: () => NodeJS.ProcessEnv
  readonly fs?: NewProjectScaffoldFileSystem
}

const MAX_FOLDER_ATTEMPTS = 100
const GIT_TIMEOUT_MS = 10_000
const GIT_COMMIT_TIMEOUT_MS = 30_000
const DEFAULT_BRANCH = 'main'

const GIT_MISSING_MESSAGE =
  'Git was not found, so the folder was created without a repository. Install Git, then run "git init" there.'

/** The folder name to try on the `attempt`-th claim: the slug, then `slug-2`, `slug-3`, ... */
export function newProjectFolderCandidate(slug: string, attempt: number): string {
  return attempt === 1 ? slug : `${slug}-${attempt}`
}

export function newProjectReadme(name: string): string {
  return `# ${name}\n`
}

// Git's own identity message runs several lines; say what to do instead.
// Otherwise its last line ("error: gpg failed to sign the data") says enough.
export function describeCommitFailure(stderr: string): string {
  if (/identity unknown|tell me who you are|no (name|email) was given/i.test(stderr)) {
    return 'Git has no name or email on this machine. Set user.name and user.email, then commit.'
  }
  return lastLine(stderr) ?? 'Git could not make the first commit.'
}

function lastLine(text: string): string | undefined {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1)
}

function errnoCode(cause: unknown): string | undefined {
  return (cause as NodeJS.ErrnoException | undefined)?.code
}

/**
 * Claims the first free folder among `slug`, `slug-2`, ... Each folder is
 * created without `recursive`, so creating it is the claim: a name taken by a
 * folder or a file fails with EEXIST and the next one is tried.
 */
async function claimFolder(
  fs: NewProjectScaffoldFileSystem,
  parentDirectory: string,
  slug: string
): Promise<string> {
  for (let attempt = 1; attempt <= MAX_FOLDER_ATTEMPTS; attempt++) {
    const folder = join(parentDirectory, newProjectFolderCandidate(slug, attempt))
    try {
      await fs.mkdir(folder)
      return folder
    } catch (cause) {
      if (errnoCode(cause) === 'EEXIST') continue
      throw new Error(`Could not create the project folder: ${folder}`, { cause })
    }
  }
  throw new Error(`Every folder name for "${slug}" is taken in ${parentDirectory}.`)
}

export async function scaffoldNewProject(
  options: ScaffoldNewProjectOptions
): Promise<NewProjectScaffold> {
  const fs = options.fs ?? nodeFs
  const run = options.runCommand ?? defaultRunCommand
  const readEnv = options.env ?? ((): NodeJS.ProcessEnv => process.env)
  const name = options.name.trim()

  const workspaceRoot = await claimFolder(fs, options.parentDirectory, newProjectFolderName(name))
  const git = (args: readonly string[], timeoutMs = GIT_TIMEOUT_MS): Promise<CommandOutput> =>
    run('git', args, {
      cwd: workspaceRoot,
      timeoutMs,
      env: { ...readEnv(), GIT_TERMINAL_PROMPT: '0' }
    })

  try {
    await fs.writeFile(join(workspaceRoot, 'README.md'), newProjectReadme(name))

    let branch = DEFAULT_BRANCH
    try {
      const configured = await git(['config', '--get', 'init.defaultBranch'])
      const value = configured.code === 0 ? configured.stdout.trim() : ''
      if (value.length > 0 && !/\s/.test(value)) branch = value
    } catch (cause) {
      if (isCommandMissingError(cause)) {
        return { workspaceRoot, warning: { kind: 'git-missing', message: GIT_MISSING_MESSAGE } }
      }
      // Any other failure reading the config falls back to the default branch.
    }

    const init = await git(['init', `--initial-branch=${branch}`])
    if (init.code !== 0) {
      throw new Error(
        `Could not create the Git repository: ${lastLine(init.stderr) ?? `exit code ${init.code}`}`
      )
    }
    // Named and forced so a global ignore rule cannot drop it.
    const add = await git(['add', '--force', '--', 'README.md'])
    if (add.code !== 0) {
      throw new Error(
        `Could not stage the README: ${lastLine(add.stderr) ?? `exit code ${add.code}`}`
      )
    }
  } catch (cause) {
    // Nothing else knows this folder yet, so a failed scaffold removes it.
    await fs.rm(workspaceRoot, { recursive: true, force: true }).catch(() => undefined)
    throw cause
  }

  // Only the commit may fail softly.
  try {
    const commit = await git(['commit', '--message', 'Initial commit'], GIT_COMMIT_TIMEOUT_MS)
    return commit.code === 0
      ? { workspaceRoot, warning: null }
      : {
          workspaceRoot,
          warning: { kind: 'commit-failed', message: describeCommitFailure(commit.stderr) }
        }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Git could not make the first commit.'
    return { workspaceRoot, warning: { kind: 'commit-failed', message } }
  }
}
