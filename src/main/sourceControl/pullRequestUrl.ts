/**
 * The only URLs the renderer may ask the OS to open from the pull request
 * list: `https://github.com/...` pages, with no credentials and no port. The
 * URL is re-serialized from its parsed form, so what opens is what was checked.
 */
export function toAllowedGitHubUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'github.com' ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== ''
  ) {
    return null
  }
  return url.href
}
