/**
 * Reads which branch a project's folder has checked out, and its commit, for
 * the right panel's pull request header. Cheap enough to run on every header
 * refresh (three short git calls), so a branch switched in a terminal shows
 * up on the next one.
 *
 * Git gets an argument array (no shell), `GIT_TERMINAL_PROMPT=0` so a
 * credential helper cannot block it, `LC_ALL=C` for untranslated output, and
 * a timeout; it waits for the login-shell PATH (`ready`), like the GitHub
 * repository resolver.
 */
import {
  CommandTimeoutError,
  isCommandMissingError,
  type RunCommand
} from '../providers/runCommand'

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
      await options.ready
      const git = (args: readonly string[]): ReturnType<RunCommand> =>
        options.runCommand('git', ['-C', workspaceRoot, ...args], {
          timeoutMs: GIT_TIMEOUT_MS,
          env: { ...options.env(), GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
        })
      try {
        const inside = await git(['rev-parse', '--is-inside-work-tree'])
        if (inside.code !== 0 || inside.stdout.trim() !== 'true') {
          return { kind: 'not_a_repository' }
        }
        const [symbolic, head] = await Promise.all([
          git(['symbolic-ref', '--quiet', '--short', 'HEAD']),
          git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
        ])
        const name = symbolic.stdout.trim()
        if (symbolic.code !== 0 || name.length === 0) return { kind: 'detached' }
        const sha = head.stdout.trim().toLowerCase()
        return { kind: 'branch', name, headSha: head.code === 0 && sha.length > 0 ? sha : null }
      } catch (cause) {
        if (isCommandMissingError(cause)) return { kind: 'git_unavailable' }
        if (cause instanceof CommandTimeoutError) return { kind: 'timeout' }
        return {
          kind: 'failed',
          message: cause instanceof Error ? cause.message : 'Git could not run.'
        }
      }
    }
  }
}
