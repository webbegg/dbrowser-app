/**
 * Runs `git -C <workspaceRoot> remote -v` for a project and picks its GitHub
 * repository (see `selectGitHubRemote`). Git gets an argument array (no
 * shell), `GIT_TERMINAL_PROMPT=0` so a credential helper cannot block it,
 * `LC_ALL=C` for untranslated output, and a timeout. A folder that is not a
 * repository, has no GitHub remote, or where git is missing resolves null.
 *
 * Answers are cached like the upstream identity resolver: 15 minutes for a
 * repository, 1 minute for none (so a remote added a moment ago shows up
 * soon); a timeout is never cached.
 */
import type { RunCommand } from '../../providers/runCommand'
import { selectGitHubRemote, type GitHubRemote } from './gitHubRemote'

const POSITIVE_TTL_MS = 15 * 60_000
const NEGATIVE_TTL_MS = 60_000
const GIT_TIMEOUT_MS = 5_000

export interface GitHubRepositoryResolver {
  resolve(
    workspaceRoot: string,
    options?: { readonly refresh?: boolean }
  ): Promise<GitHubRemote | null>
}

export function createGitHubRepositoryResolver(options: {
  readonly runCommand: RunCommand
  readonly env: () => NodeJS.ProcessEnv
  /** Settles once PATH is repaired from the login shell; git waits for it. */
  readonly ready?: Promise<unknown>
  readonly now?: () => number
}): GitHubRepositoryResolver {
  const now = options.now ?? Date.now
  const cache = new Map<string, { remote: GitHubRemote | null; expiresAt: number }>()

  const read = async (
    workspaceRoot: string
  ): Promise<{ remote: GitHubRemote | null; ttlMs: number }> => {
    await options.ready
    try {
      const output = await options.runCommand('git', ['-C', workspaceRoot, 'remote', '-v'], {
        timeoutMs: GIT_TIMEOUT_MS,
        env: { ...options.env(), GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
      })
      if (output.code !== 0) return { remote: null, ttlMs: NEGATIVE_TTL_MS }
      const remote = selectGitHubRemote(output.stdout)
      return { remote, ttlMs: remote === null ? NEGATIVE_TTL_MS : POSITIVE_TTL_MS }
    } catch {
      // git missing, or too slow this time: not a repository as far as this read goes.
      return { remote: null, ttlMs: 0 }
    }
  }

  return {
    resolve: async (workspaceRoot, resolveOptions) => {
      const held = cache.get(workspaceRoot)
      if (resolveOptions?.refresh !== true && held !== undefined && held.expiresAt > now()) {
        return held.remote
      }
      const answer = await read(workspaceRoot)
      if (answer.ttlMs > 0) {
        cache.set(workspaceRoot, { remote: answer.remote, expiresAt: now() + answer.ttlMs })
      } else {
        cache.delete(workspaceRoot)
      }
      return answer.remote
    }
  }
}
