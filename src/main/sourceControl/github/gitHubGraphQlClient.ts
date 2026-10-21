/**
 * Sends one GraphQL document to GitHub through the shared transport
 * (`gitHubHttp.ts`: bearer token, API version, user agent, 30 s timeout,
 * rate-limit accounting and error kinds) and parses the answer. A body larger
 * than a list holds is not read to its end.
 */
import { gitHubApiUrls } from './gitHubApi'
import type { GitHubCredential } from './gitHubCredentials'
import { GitHubApiError, sendGitHubRequest, type GitHubTransportOptions } from './gitHubHttp'

export { GitHubApiError, type GitHubApiErrorKind } from './gitHubHttp'

export interface GitHubGraphQlClient {
  /**
   * Resolves with the parsed body of a successful answer. `interactive` reads
   * (the reader asked) may spend the quota's reserve and go through a pause.
   */
  query(
    credential: GitHubCredential,
    document: string,
    variables?: Record<string, unknown>,
    options?: { readonly interactive?: boolean }
  ): Promise<unknown>
}

/** Large enough for a hundred rows with their labels; a bigger body is not a list answer. */
const MAX_BODY_BYTES = 8 * 1024 * 1024

export function createGitHubGraphQlClient(options: GitHubTransportOptions): GitHubGraphQlClient {
  const url = gitHubApiUrls('github.com').graphql

  return {
    query: async (credential, document, variables = {}, queryOptions) => {
      const answer = await sendGitHubRequest(options, {
        credential,
        url,
        method: 'POST',
        accept: 'application/vnd.github+json',
        body: JSON.stringify({ query: document, variables }),
        graphql: true,
        maxBytes: MAX_BODY_BYTES,
        interactive: queryOptions?.interactive === true
      })
      if (answer.truncated) {
        throw new GitHubApiError('failed', 'GitHub answered with more than a list holds.')
      }
      try {
        return JSON.parse(answer.body) as unknown
      } catch {
        throw new GitHubApiError('failed', 'GitHub answered with something that is not JSON.')
      }
    }
  }
}
