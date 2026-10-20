// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Provider (coding-agent harness) snapshot shared by the main process and the
 * renderer.
 *
 * Reduced from the upstream `ServerProvider` contract: one built-in instance
 * per driver, so there is no instance id or enabled flag, and models, slash
 * commands, skills, usage limits and advisories are not part of phase 1. The
 * auth block carries a display label only; account emails never leave the
 * main process.
 */

export const SERVER_PROVIDER_KINDS = ['claudeAgent', 'codex'] as const
export type ServerProviderKind = (typeof SERVER_PROVIDER_KINDS)[number]

export type ServerProviderState = 'ready' | 'warning' | 'error' | 'disabled'

export type ServerProviderAuthStatus = 'authenticated' | 'unauthenticated' | 'unknown'

export interface ServerProviderAuth {
  readonly status: ServerProviderAuthStatus
  /** Display label such as a subscription plan; never an email or token. */
  readonly label?: string
}

export interface ServerProvider {
  readonly provider: ServerProviderKind
  readonly displayName: string
  readonly installed: boolean
  readonly version: string | null
  readonly status: ServerProviderState
  readonly auth: ServerProviderAuth
  readonly message: string | null
  /** ISO timestamp of the probe that produced this snapshot. */
  readonly checkedAt: string
}
