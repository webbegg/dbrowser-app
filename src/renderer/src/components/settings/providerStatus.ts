// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import type { ServerProvider } from '@shared/contracts/provider'

/**
 * Visual treatment for each provider status. Centralized so the onboarding
 * cards and the settings rows share the same language.
 */
export const PROVIDER_STATUS_STYLES = {
  disabled: {
    dot: 'bg-muted-foreground/50'
  },
  error: {
    dot: 'bg-destructive'
  },
  ready: {
    dot: 'bg-success'
  },
  warning: {
    dot: 'bg-warning'
  }
} as const

export type ProviderStatusKey = keyof typeof PROVIDER_STATUS_STYLES

/**
 * Derive the headline + detail copy shown under a provider's name. Prefers
 * `provider.message` for probe-supplied detail and falls back to generic
 * phrasing before the first probe. A ready provider without account metadata
 * remains available and does not imply an authentication failure.
 */
export function getProviderSummary(provider: ServerProvider | undefined): {
  readonly headline: string
  readonly detail: string | null
} {
  if (!provider) {
    return {
      headline: 'Checking provider status',
      detail: 'Waiting for installation and authentication details.'
    }
  }
  if (provider.status === 'disabled') {
    return {
      headline: 'Disabled',
      detail: provider.message ?? 'This provider is installed but disabled in dbrowser.'
    }
  }
  if (!provider.installed) {
    return {
      headline: 'Not found',
      detail: provider.message ?? 'CLI not detected on PATH.'
    }
  }
  if (provider.auth.status === 'unauthenticated') {
    const authLabel = provider.auth.label
    return {
      headline: authLabel ? `Not authenticated · ${authLabel}` : 'Not authenticated',
      detail: provider.message ?? null
    }
  }
  if (provider.status === 'warning') {
    return {
      headline: 'Needs attention',
      detail:
        provider.message ?? 'The provider is installed, but dbrowser could not fully verify it.'
    }
  }
  if (provider.status === 'error') {
    return {
      headline: 'Unavailable',
      detail: provider.message ?? 'The provider failed its startup checks.'
    }
  }
  if (provider.auth.status === 'authenticated') {
    const authLabel = provider.auth.label
    return {
      headline: authLabel ? `Authenticated · ${authLabel}` : 'Authenticated',
      detail: provider.message ?? null
    }
  }
  return {
    headline: 'Available',
    detail: provider.message ?? null
  }
}

/**
 * Normalize a version string for display. Adds the `v` prefix when the
 * provider reported a bare version (e.g. `1.2.3`).
 */
export function getProviderVersionLabel(version: string | null | undefined): string | null {
  if (!version) return null
  return /^\d/.test(version) ? `v${version}` : version
}
