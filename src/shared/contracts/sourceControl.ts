/**
 * What the renderer may know about the GitHub credential: where it comes
 * from and whose account it is. The token itself never leaves the main
 * process.
 */

/**
 * `settings` — a token saved in Settings (encrypted with the OS keychain);
 * `env` — `GH_TOKEN` / `GITHUB_TOKEN`; `gh` — `gh auth token`; `none` — nothing.
 */
export type GitHubAuthSource = 'settings' | 'env' | 'gh' | 'none'

export interface GitHubAuthStatus {
  readonly source: GitHubAuthSource
  /** The account the token signs in as, once GitHub has said. */
  readonly login?: string
  /** Whether a token can be saved here: false when the OS offers no encryption. */
  readonly canStoreToken: boolean
  /** Why the credential could not be checked (refused token, offline, rate limited). */
  readonly problem?: string
}

/** Where GitHub creates a fine-grained personal access token. */
export const GITHUB_FINE_GRAINED_TOKEN_URL =
  'https://github.com/settings/personal-access-tokens/new'
