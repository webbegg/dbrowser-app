// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Which GitHub repository a checkout belongs to, from `git remote -v`.
 *
 * Ported from the upstream repository identity resolver (fetch remotes,
 * `upstream` before `origin`, then the first remote by name), its remote URL
 * normalization, and the GitHub API host rule for SSH aliases. Only remotes
 * on github.com count for now; a remote on another host is skipped rather
 * than chosen, so a GitLab `upstream` does not hide a GitHub `origin`.
 */

export interface GitHubRepositoryLocator {
  readonly host: 'github.com'
  readonly owner: string
  readonly name: string
  /** `owner/name`, as written in the remote. */
  readonly repository: string
}

export interface GitHubRemote extends GitHubRepositoryLocator {
  readonly remoteName: string
}

/** The fetch remotes in `git remote -v` output, by name. */
export function parseFetchRemotes(
  stdout: string
): ReadonlyArray<{ readonly name: string; readonly url: string }> {
  return stdout
    .split('\n')
    .map((line) => /^(\S+)\s+(\S+)\s+\(fetch\)$/u.exec(line.trim()))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => ({ name: match[1]!, url: match[2]! }))
}

/** What GitHub allows in an owner or repository name. */
const REPOSITORY_PART = /^[A-Za-z0-9._-]+$/

/**
 * The host and path of a remote URL: `https://`, `http://`, `git://` and
 * `ssh://` URLs (credentials and ports dropped), and scp-style
 * `user@host:path`. Null for local paths and anything else.
 */
function remoteHostAndPath(url: string): { host: string; path: string; scp: boolean } | null {
  const value = url.trim()
  if (/^(?:ssh|https?|git):\/\//i.test(value)) {
    try {
      const parsed = new URL(value)
      return parsed.hostname ? { host: parsed.hostname, path: parsed.pathname, scp: false } : null
    } catch {
      return null
    }
  }
  const scp = /^[A-Za-z0-9._-]+@([^:/\s]+):([^\s]+)$/u.exec(value)
  return scp ? { host: scp[1]!, path: scp[2]!, scp: true } : null
}

/**
 * The GitHub repository a remote URL names, or null for a remote that is not
 * on github.com. A dotless SSH host is an alias from `~/.ssh/config`; one with
 * "github" in it is read through github.com, which it almost always stands for.
 */
export function parseGitHubRemoteUrl(url: string): GitHubRepositoryLocator | null {
  const parsed = remoteHostAndPath(url)
  if (parsed === null) return null
  const host = parsed.host.toLowerCase()
  const isGitHub =
    host === 'github.com' || (parsed.scp && !host.includes('.') && host.includes('github'))
  if (!isGitHub) return null
  const segments = parsed.path
    .replace(/\/+$/u, '')
    .replace(/\.git$/iu, '')
    .split('/')
    .filter((segment) => segment.length > 0)
  if (segments.length !== 2) return null
  const [owner, name] = segments as [string, string]
  if (!REPOSITORY_PART.test(owner) || !REPOSITORY_PART.test(name)) return null
  return { host: 'github.com', owner, name, repository: `${owner}/${name}` }
}

/** `upstream` first (the repository a fork tracks), then `origin`, then by name. */
function remoteRank(name: string): number {
  if (name === 'upstream') return 0
  if (name === 'origin') return 1
  return 2
}

/** The GitHub repository a checkout's remotes point at, or null when none is on GitHub. */
export function selectGitHubRemote(remotesOutput: string): GitHubRemote | null {
  const candidates = parseFetchRemotes(remotesOutput)
    .flatMap((remote) => {
      const locator = parseGitHubRemoteUrl(remote.url)
      return locator === null ? [] : [{ ...locator, remoteName: remote.name }]
    })
    .toSorted(
      (left, right) =>
        remoteRank(left.remoteName) - remoteRank(right.remoteName) ||
        left.remoteName.localeCompare(right.remoteName)
    )
  return candidates[0] ?? null
}
