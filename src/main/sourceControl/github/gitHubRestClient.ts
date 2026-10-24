/**
 * Reads one REST path from GitHub through the shared transport
 * (`gitHubHttp.ts`), with the `Accept` header the caller picks (JSON, or a
 * media type such as `application/vnd.github.diff`) and a byte cap the body
 * is read up to and no further. The body comes back as text; decoding it is
 * the caller's job, since a diff is not JSON.
 */
import { gitHubApiUrls } from './gitHubApi'
import type { GitHubCredential } from './gitHubCredentials'
import {
  sendGitHubRequest,
  type GitHubBodyTimeout,
  type GitHubTransportOptions
} from './gitHubHttp'

export interface GitHubRestClient {
  /**
   * `path` is relative to the API root (`repos/{owner}/{name}/...`), already
   * encoded. Rejects with a `GitHubApiError` unless GitHub answered 2xx.
   */
  get(
    credential: GitHubCredential,
    path: string,
    options: {
      readonly accept: string
      readonly maxBytes: number
      readonly interactive?: boolean
      /** For a large body: the timeout covers the headers, and the body gets these limits. */
      readonly bodyTimeout?: GitHubBodyTimeout
      /** Stops the read when it aborts, with a `GitHubAbortedError`. */
      readonly signal?: AbortSignal
    }
  ): Promise<{ readonly body: string; readonly truncated: boolean }>
}

export function createGitHubRestClient(options: GitHubTransportOptions): GitHubRestClient {
  const base = gitHubApiUrls('github.com').rest

  return {
    get: async (credential, path, getOptions) => {
      const answer = await sendGitHubRequest(options, {
        credential,
        url: `${base}/${path}`,
        method: 'GET',
        accept: getOptions.accept,
        graphql: false,
        maxBytes: getOptions.maxBytes,
        interactive: getOptions.interactive !== false,
        ...(getOptions.bodyTimeout === undefined ? {} : { bodyTimeout: getOptions.bodyTimeout }),
        ...(getOptions.signal === undefined ? {} : { signal: getOptions.signal })
      })
      return { body: answer.body, truncated: answer.truncated }
    }
  }
}
