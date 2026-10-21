/**
 * Which links in a pull request body may be followed, and how. A body is
 * written by anyone who can open a pull request, so only absolute http(s)
 * URLs survive: `https://github.com/` pages go through the pull request
 * opener (main checks them again), any other http(s) page opens in the system
 * browser through the window's open handler, and everything else (relative
 * paths, `javascript:`, `data:`, `file:`, credentials) renders as plain text.
 */

export type MarkdownLinkTarget =
  | { readonly kind: 'github'; readonly url: string }
  | { readonly kind: 'external'; readonly url: string }

/** The same bound main puts on a URL it is asked to open. */
const MAX_LINK_LENGTH = 2048

/** The link as it may be followed, re-serialized from its parsed form; null when it may not. */
export function markdownLinkTarget(href: string | null | undefined): MarkdownLinkTarget | null {
  if (typeof href !== 'string' || href.length === 0 || href.length > MAX_LINK_LENGTH) return null
  // A relative link has no base to resolve against here; `URL` without one throws.
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.username !== '' || url.password !== '') return null
  const github = url.protocol === 'https:' && url.hostname === 'github.com' && url.port === ''
  return { kind: github ? 'github' : 'external', url: url.href }
}

export interface MarkdownLinkOpeners {
  /** The pull request opener (`openPullRequestUrl`), restricted to github.com by main. */
  readonly openGitHub: (url: string) => Promise<void>
  /** Opens an http(s) page outside the app window. */
  readonly openExternal: (url: string) => void
}

export async function openMarkdownLink(
  target: MarkdownLinkTarget,
  openers: MarkdownLinkOpeners
): Promise<void> {
  if (target.kind === 'github') {
    await openers.openGitHub(target.url)
    return
  }
  openers.openExternal(target.url)
}

/**
 * The app window turns a new-window request into the system browser and
 * never navigates itself, the same route terminal links take.
 */
export function openInSystemBrowser(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer')
}
