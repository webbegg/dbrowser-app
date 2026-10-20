// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Clone URL helpers shared by the main process and the renderer: the
 * `owner/repo` shorthand, the folder name `git clone` would pick, the
 * proposed destination, and credential redaction. Pure string functions.
 *
 * Ported from the upstream client add-project operations (shorthand, folder
 * name, destination) and the upstream clone service (redaction), which kept
 * redaction server-side; here the renderer also uses it so the Git URL
 * preview never shows a pasted token.
 */
import { ensureBrowseDirectoryPath } from './projectPaths'

const GITHUB_REPOSITORY_SHORTHAND = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]+(?:\.git)?$/

/** Treat the common owner/repository shorthand as a public GitHub HTTPS URL. */
export function normalizePastedCloneUrl(input: string): string {
  const trimmed = input.trim()
  if (!GITHUB_REPOSITORY_SHORTHAND.test(trimmed)) return trimmed
  const repository = trimmed.endsWith('.git') ? trimmed : `${trimmed}.git`
  return `https://github.com/${repository}`
}

/** True for the `owner/repo` shorthand that `normalizePastedCloneUrl` expands. */
export function isGitHubRepositoryShorthand(input: string): boolean {
  return GITHUB_REPOSITORY_SHORTHAND.test(input.trim())
}

/**
 * Folder name `git clone` would pick from a pasted clone URL. A URL can
 * arrive in any form: `https://host/owner/repo.git`, `ssh://git@host:22/
 * owner/repo`, `git@host:owner/repo.git`, with or without a query, a
 * fragment or a trailing slash. The repository is always the last segment,
 * minus the `.git` suffix.
 */
export function getCloneDirectoryName(repositoryOrRemoteUrl: string | null | undefined): string {
  const withoutQuery = (repositoryOrRemoteUrl ?? '').split(/[?#]/)[0]?.trim() ?? ''
  const schemeIndex = withoutQuery.indexOf('://')
  // A remote URL carries a host before the repository path. The host is never
  // the repository, so a link that stops at the host, or at a port, names
  // nothing.
  const hasHost = schemeIndex >= 0 || /^[^/\\:]+@[^/\\:]+:/.test(withoutQuery)
  const pathPart = schemeIndex >= 0 ? withoutQuery.slice(schemeIndex + '://'.length) : withoutQuery
  const segments = pathPart.split(/[/\\:]+/).filter((segment) => segment.trim().length > 0)
  if (hasHost && segments.length < 2) {
    return ''
  }

  const lastSegment = segments.at(-1)?.trim() ?? ''
  // A port can only sit directly behind the authority, so it is a port only
  // when nothing follows it. Deeper segments are path, even when numeric: the
  // repository in `https://host/acme/123` really is named `123`.
  if (hasHost && segments.length === 2 && /^\d+$/.test(lastSegment)) {
    return ''
  }
  return lastSegment.endsWith('.git') ? lastSegment.slice(0, -'.git'.length) : lastSegment
}

/**
 * Clone destination proposed for a directory: the directory the user picked
 * plus the repository folder inside it. Without a name the directory is the
 * destination.
 */
export function getCloneDestinationPath(
  directoryPath: string,
  directoryName: string | null | undefined
): string {
  const name = directoryName?.trim() ?? ''
  if (name.length === 0) {
    return directoryPath
  }
  return `${ensureBrowseDirectoryPath(directoryPath)}${name}`
}

/**
 * The URL people see. A pasted `https://user:token@host/…` must not be shown
 * or sent to the renderer; git still gets the original.
 */
export function redactRemoteUrl(remoteUrl: string): string {
  try {
    const url = new URL(remoteUrl)
    // Clone URLs have no legitimate query; when one is present it is a token.
    if (url.username.length === 0 && url.password.length === 0 && url.search.length === 0) {
      return remoteUrl
    }
    url.username = ''
    url.password = ''
    url.search = ''
    return url.toString()
  } catch {
    return remoteUrl
  }
}

// Userinfo may itself contain `@`; everything up to the last one before the
// host boundary goes.
const URL_WITH_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/]+@/gi

/** Drops `user:token@` from any URL embedded in free text. */
export function redactUrlCredentials(text: string): string {
  return text.replace(URL_WITH_USERINFO, '$1')
}
