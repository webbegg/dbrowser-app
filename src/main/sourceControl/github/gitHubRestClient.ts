/**
 * Reads one REST path from GitHub through the shared transport
 * (`gitHubHttp.ts`), with the `Accept` header the caller picks (JSON, or a
 * media type such as `application/vnd.github.diff`) and a byte cap the body
 * is read up to and no further. The body comes back as text; decoding it is
 * the caller's job, since a diff is not JSON. `post` and `put` send one JSON
 * body (a write the reader asked for) and read GitHub's JSON answer the same way.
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
  /**
   * Sends `body` as JSON to `path` (relative to the API root, already
   * encoded). Rejects with a `GitHubApiError` unless GitHub answered 2xx.
   */
  post(
    credential: GitHubCredential,
    path: string,
    options: GitHubWriteOptions
  ): Promise<{ readonly body: string; readonly truncated: boolean }>
  /** As `post`, with `PUT` (a merge, say). */
  put(
    credential: GitHubCredential,
    path: string,
    options: GitHubWriteOptions
  ): Promise<{ readonly body: string; readonly truncated: boolean }>
}

export interface GitHubWriteOptions {
  readonly body: unknown
  readonly maxBytes: number
}

export function createGitHubRestClient(options: GitHubTransportOptions): GitHubRestClient {
  const base = gitHubApiUrls('github.com').rest

  const write = async (
    method: 'POST' | 'PUT',
    credential: GitHubCredential,
    path: string,
    writeOptions: GitHubWriteOptions
  ): Promise<{ readonly body: string; readonly truncated: boolean }> => {
    const answer = await sendGitHubRequest(options, {
      credential,
      url: `${base}/${path}`,
      method,
      accept: 'application/vnd.github+json',
      body: JSON.stringify(writeOptions.body),
      graphql: false,
      maxBytes: writeOptions.maxBytes,
      interactive: true
    })
    return { body: answer.body, truncated: answer.truncated }
  }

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
    },
    post: (credential, path, postOptions) => write('POST', credential, path, postOptions),
    put: (credential, path, putOptions) => write('PUT', credential, path, putOptions)
  }
}
