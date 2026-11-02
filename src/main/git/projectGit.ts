/**
 * Git run in a project's folder, hardened the same way for every read that
 * needs it (the right panel's local changes, git status, file list and the
 * header's current branch).
 *
 * Git gets an argument array (no shell), `GIT_TERMINAL_PROMPT=0` so a
 * credential helper cannot block it, `LC_ALL=C` for untranslated output, and
 * a timeout; it waits for the login-shell PATH (`ready`). Opening checks the
 * folder is inside a work tree. Anything that keeps git from answering
 * throws a `ProjectGitFailure` with a typed kind and the shared message.
 */
import {
  CommandTimeoutError,
  isCommandMissingError,
  type CommandOutput,
  type RunCommand
} from '../providers/runCommand'

export type ProjectGitFailureKind = 'not_a_repository' | 'git_unavailable' | 'timeout' | 'failed'

/** What a reader is told when git could not answer, the same from every read. */
export const PROJECT_GIT_MESSAGES = {
  not_a_repository: 'The project folder is not a git repository.',
  git_unavailable: 'Git is not installed or not on the PATH.',
  timeout: 'Git took too long to answer.'
} as const satisfies Partial<Record<ProjectGitFailureKind, string>>

/** Git could not answer: not a repository, not installed, too slow, or it failed. */
export class ProjectGitFailure extends Error {
  constructor(
    readonly kind: ProjectGitFailureKind,
    message: string
  ) {
    super(message)
  }
}

export type ProjectGit = (
  args: readonly string[],
  options?: { readonly maxOutputChars?: number }
) => Promise<CommandOutput>

export interface ProjectGitOptions {
  readonly runCommand: RunCommand
  readonly env: () => NodeJS.ProcessEnv
  /** Settles once PATH is repaired from the login shell; git waits for it. */
  readonly ready?: Promise<unknown>
  readonly timeoutMs: number
}

/** A git runner bound to `root`, once `root` is known to be inside a work tree. */
export async function openProjectGit(
  options: ProjectGitOptions,
  root: string
): Promise<ProjectGit> {
  await options.ready
  const git: ProjectGit = async (args, gitOptions) => {
    try {
      return await options.runCommand('git', ['-C', root, ...args], {
        timeoutMs: options.timeoutMs,
        env: { ...options.env(), GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
        ...(gitOptions?.maxOutputChars ? { maxOutputChars: gitOptions.maxOutputChars } : {})
      })
    } catch (cause) {
      if (isCommandMissingError(cause)) {
        throw new ProjectGitFailure('git_unavailable', PROJECT_GIT_MESSAGES.git_unavailable)
      }
      if (cause instanceof CommandTimeoutError) {
        throw new ProjectGitFailure('timeout', PROJECT_GIT_MESSAGES.timeout)
      }
      throw new ProjectGitFailure(
        'failed',
        cause instanceof Error ? cause.message : 'Git could not run.'
      )
    }
  }
  const inside = await git(['rev-parse', '--is-inside-work-tree'])
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') {
    throw new ProjectGitFailure('not_a_repository', PROJECT_GIT_MESSAGES.not_a_repository)
  }
  return git
}

/** The checked-out branch's short name; null on a detached HEAD. */
export async function currentBranch(git: ProjectGit): Promise<string | null> {
  const head = await git(['symbolic-ref', '--quiet', '--short', 'HEAD'])
  return head.code === 0 ? head.stdout.trim() || null : null
}
