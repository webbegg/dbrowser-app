/**
 * Reads which branch a project's folder has checked out, and its commit, for
 * the right panel's pull request header. Cheap enough to run on every header
 * refresh (three short git calls), so a branch switched in a terminal shows
 * up on the next one.
 *
 * Git runs hardened in the project's folder (`openProjectGit`), with a short
 * timeout.
 */
import type { RunCommand } from '../providers/runCommand'
import { currentBranch, openProjectGit, ProjectGitFailure } from '../git/projectGit'

const GIT_TIMEOUT_MS = 5_000

export type GitBranchState =
  /** `headSha` is null on an unborn branch (no commit yet). */
  | { readonly kind: 'branch'; readonly name: string; readonly headSha: string | null }
  | { readonly kind: 'detached' }
  | { readonly kind: 'not_a_repository' }
  | { readonly kind: 'git_unavailable' }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'failed'; readonly message: string }

export interface GitBranchReader {
  read(workspaceRoot: string): Promise<GitBranchState>
}

export function createGitBranchReader(options: {
  readonly runCommand: RunCommand
  readonly env: () => NodeJS.ProcessEnv
  /** Settles once PATH is repaired from the login shell; git waits for it. */
  readonly ready?: Promise<unknown>
}): GitBranchReader {
  return {
    read: async (workspaceRoot) => {
      try {
        const git = await openProjectGit({ ...options, timeoutMs: GIT_TIMEOUT_MS }, workspaceRoot)
        const [name, head] = await Promise.all([
          currentBranch(git),
          git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
        ])
        if (name === null) return { kind: 'detached' }
        const sha = head.stdout.trim().toLowerCase()
        return { kind: 'branch', name, headSha: head.code === 0 && sha.length > 0 ? sha : null }
      } catch (cause) {
        if (!(cause instanceof ProjectGitFailure)) throw cause
        return cause.kind === 'failed'
          ? { kind: 'failed', message: cause.message }
          : { kind: cause.kind }
      }
    }
  }
}
