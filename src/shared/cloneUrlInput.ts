/**
 * Reads what was typed into the Git URL source. Upstream passes anything
 * through and lets git judge it at clone time; dbrowser checks the shape
 * first so the preview can name the folder and the main process never hands
 * git an option-like or exotic-transport argument. Accepted: `owner/repo`
 * (GitHub over HTTPS), `http(s)://`, `ssh://`, `git://`, `file://`,
 * scp-like `user@host:path`, and absolute local paths. The display URL never
 * carries embedded credentials; `remoteUrl` (what git gets) keeps them.
 */
import {
  getCloneDirectoryName,
  isGitHubRepositoryShorthand,
  normalizePastedCloneUrl,
  redactRemoteUrl
} from './cloneUrl'
import { isWindowsDrivePath } from './path'

export type CloneUrlInput =
  | { readonly kind: 'empty' }
  | { readonly kind: 'invalid'; readonly error: string }
  | {
      readonly kind: 'valid'
      /** What git is given; may carry credentials. */
      readonly remoteUrl: string
      /** Credential-free; safe to show. */
      readonly displayUrl: string
      /** The folder `git clone` creates. */
      readonly directoryName: string
    }

const SUPPORTED_SCHEMES = new Set(['https', 'http', 'ssh', 'git', 'file', 'git+ssh', 'ssh+git'])
const URL_SCHEME = /^([a-z][a-z0-9+.-]*):\/\//i
// `[user@]host:path`, the scp-like syntax git reads as SSH.
const SCP_LIKE = /^(?:[^@\s/\\:]+@)?[^@\s/\\:]+:[^/\\]?.*$/

const GENERIC_ERROR = 'Enter an HTTPS or SSH clone URL, or owner/repo.'

function isSupportedShape(value: string): string | null {
  const scheme = URL_SCHEME.exec(value)?.[1]?.toLowerCase()
  if (scheme !== undefined) {
    return SUPPORTED_SCHEMES.has(scheme)
      ? null
      : `Unsupported URL scheme "${scheme}". Use HTTPS, SSH or owner/repo.`
  }
  if (value.startsWith('/') || isWindowsDrivePath(value)) return null
  // A transport helper (`ext::…`) or a one-letter "host" (a drive) is not scp-like.
  if (value.includes('::') || /^[a-z]:/i.test(value)) return GENERIC_ERROR
  return SCP_LIKE.test(value) ? null : GENERIC_ERROR
}

export function parseCloneUrlInput(input: string): CloneUrlInput {
  const trimmed = input.trim()
  if (trimmed.length === 0) return { kind: 'empty' }
  if (/\s/.test(trimmed)) return { kind: 'invalid', error: 'A clone URL cannot contain spaces.' }
  if (trimmed.startsWith('-')) return { kind: 'invalid', error: GENERIC_ERROR }

  if (!isGitHubRepositoryShorthand(trimmed)) {
    const shapeError = isSupportedShape(trimmed)
    if (shapeError !== null) return { kind: 'invalid', error: shapeError }
  }

  const remoteUrl = normalizePastedCloneUrl(trimmed)
  const directoryName = getCloneDirectoryName(remoteUrl)
  if (directoryName.length === 0 || directoryName === '.' || directoryName === '..') {
    return { kind: 'invalid', error: 'This URL does not name a repository.' }
  }
  return { kind: 'valid', remoteUrl, displayUrl: redactRemoteUrl(remoteUrl), directoryName }
}
