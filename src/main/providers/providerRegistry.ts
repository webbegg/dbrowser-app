/**
 * Holds the last provider snapshots and runs the probes.
 *
 * - Probes wait for `ready` (the login-shell PATH repair) and run in parallel.
 * - Concurrent callers share one in-flight probe per provider.
 * - `getProviders` reuses an installed snapshot but always re-probes a
 *   provider whose last snapshot said "not installed", so a CLI installed a
 *   moment ago shows up without a manual refresh.
 */
import {
  SERVER_PROVIDER_KINDS,
  type ServerProvider,
  type ServerProviderKind
} from '@shared/contracts/provider'

export type ProviderProbe = () => Promise<ServerProvider>

export interface ProviderRegistry {
  getProviders(): Promise<ServerProvider[]>
  refreshProviders(): Promise<ServerProvider[]>
}

const DISPLAY_NAMES: Record<ServerProviderKind, string> = {
  claudeAgent: 'Claude Code',
  codex: 'Codex'
}

export function createProviderRegistry(options: {
  readonly probes: Record<ServerProviderKind, ProviderProbe>
  readonly ready?: Promise<unknown>
  readonly now?: () => Date
}): ProviderRegistry {
  const ready = (options.ready ?? Promise.resolve()).catch(() => undefined)
  const now = options.now ?? (() => new Date())
  const snapshots = new Map<ServerProviderKind, ServerProvider>()
  const inFlight = new Map<ServerProviderKind, Promise<ServerProvider>>()

  const probe = (kind: ServerProviderKind): Promise<ServerProvider> => {
    const existing = inFlight.get(kind)
    if (existing) return existing

    const run = (async (): Promise<ServerProvider> => {
      await ready
      try {
        return await options.probes[kind]()
      } catch (cause) {
        console.error(`The ${DISPLAY_NAMES[kind]} provider check failed.`, cause)
        return {
          provider: kind,
          displayName: DISPLAY_NAMES[kind],
          installed: true,
          version: null,
          status: 'error',
          auth: { status: 'unknown' },
          message: `Could not check ${DISPLAY_NAMES[kind]}.`,
          checkedAt: now().toISOString()
        }
      }
    })().then((snapshot) => {
      snapshots.set(kind, snapshot)
      inFlight.delete(kind)
      return snapshot
    })
    inFlight.set(kind, run)
    return run
  }

  return {
    getProviders: () =>
      Promise.all(
        SERVER_PROVIDER_KINDS.map((kind) => {
          const cached = snapshots.get(kind)
          return cached?.installed && !inFlight.has(kind) ? cached : probe(kind)
        })
      ),
    refreshProviders: () => Promise.all(SERVER_PROVIDER_KINDS.map(probe))
  }
}
