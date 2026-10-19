/**
 * Coding-agent provider snapshots from the main process. `load` reads the
 * last snapshots once (the main process probes when it has none); `refresh`
 * re-probes every provider; `refreshProvider` re-probes one (after its setup
 * terminal closed) and counts it as being checked meanwhile.
 *
 * Answers can arrive out of order: a provider's snapshot is replaced only by
 * one requested after the snapshot it holds, so a slow full refresh never
 * undoes a newer single re-probe.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import {
  SERVER_PROVIDER_KINDS,
  type DesktopBridge,
  type ServerProvider,
  type ServerProviderKind
} from '@shared/contracts'

export type ProvidersBridge = Pick<
  DesktopBridge,
  'getProviders' | 'refreshProviders' | 'refreshProvider'
>

interface ProvidersState {
  readonly providers: ServerProvider[] | null
  readonly refreshing: boolean
  /** Re-probes in flight per provider (absent when none). */
  readonly checking: Readonly<Partial<Record<ServerProviderKind, number>>>
  readonly error: string | null
  load: () => Promise<void>
  refresh: () => Promise<void>
  refreshProvider: (provider: ServerProviderKind) => Promise<void>
}

const LOAD_ERROR = 'Could not check your agents.'

export function createProvidersStore(
  readBridge: () => Partial<ProvidersBridge> | undefined
): UseBoundStore<StoreApi<ProvidersState>> {
  let loading: Promise<void> | null = null
  let refreshing: Promise<void> | null = null
  /** Orders requests: the request time of the snapshot each provider holds. */
  let clock = 0
  const appliedAt = new Map<ServerProviderKind, number>()

  const bridge = (): Partial<ProvidersBridge> => readBridge() ?? {}

  return create<ProvidersState>()((set, get) => {
    /** Folds snapshots requested at `requestedAt` into the list, skipping newer ones. */
    const apply = (snapshots: ReadonlyArray<ServerProvider>, requestedAt: number): void => {
      let providers = get().providers ?? []
      for (const snapshot of snapshots) {
        if ((appliedAt.get(snapshot.provider) ?? 0) > requestedAt) continue
        appliedAt.set(snapshot.provider, requestedAt)
        const index = providers.findIndex((entry) => entry.provider === snapshot.provider)
        providers =
          index === -1
            ? [...providers, snapshot]
            : providers.map((entry, at) => (at === index ? snapshot : entry))
      }
      const order = (entry: ServerProvider): number => SERVER_PROVIDER_KINDS.indexOf(entry.provider)
      set({ providers: [...providers].sort((a, b) => order(a) - order(b)), error: null })
    }

    return {
      providers: null,
      refreshing: false,
      checking: {},
      error: null,
      load: () => {
        if (get().providers !== null) return Promise.resolve()
        loading ??= (async () => {
          const requestedAt = ++clock
          try {
            const getProviders = bridge().getProviders
            apply(getProviders ? await getProviders() : [], requestedAt)
          } catch (cause) {
            console.error(LOAD_ERROR, cause)
            set({ error: LOAD_ERROR })
          } finally {
            loading = null
          }
        })()
        return loading
      },
      refresh: () => {
        refreshing ??= (async () => {
          const requestedAt = ++clock
          set({ refreshing: true })
          try {
            const refreshProviders = bridge().refreshProviders
            apply(refreshProviders ? await refreshProviders() : [], requestedAt)
          } catch (cause) {
            console.error(LOAD_ERROR, cause)
            set({ error: LOAD_ERROR })
          } finally {
            set({ refreshing: false })
            refreshing = null
          }
        })()
        return refreshing
      },
      refreshProvider: async (provider) => {
        const requestedAt = ++clock
        set((state) => ({
          checking: { ...state.checking, [provider]: (state.checking[provider] ?? 0) + 1 }
        }))
        try {
          const refreshProvider = bridge().refreshProvider
          if (refreshProvider) apply([await refreshProvider({ provider })], requestedAt)
        } catch (cause) {
          console.error(LOAD_ERROR, cause)
          set({ error: LOAD_ERROR })
        } finally {
          set((state) => {
            const checking = { ...state.checking }
            const left = (checking[provider] ?? 1) - 1
            if (left > 0) checking[provider] = left
            else delete checking[provider]
            return { checking }
          })
        }
      }
    }
  })
}

function readDesktopBridge(): Partial<ProvidersBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useProvidersStore = createProvidersStore(readDesktopBridge)
