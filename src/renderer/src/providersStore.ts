/**
 * Coding-agent provider snapshots from the main process. `load` reads the
 * last snapshots once (the main process probes when it has none); `refresh`
 * re-probes every provider.
 */
import { create } from 'zustand'

import type { DesktopBridge, ServerProvider } from '@shared/contracts'

interface ProvidersState {
  readonly providers: ServerProvider[] | null
  readonly refreshing: boolean
  readonly error: string | null
  load: () => Promise<void>
  refresh: () => Promise<void>
}

const LOAD_ERROR = 'Could not check your agents.'

function readBridge(): Partial<DesktopBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

let loading: Promise<void> | null = null
let refreshing: Promise<void> | null = null

export const useProvidersStore = create<ProvidersState>()((set, get) => ({
  providers: null,
  refreshing: false,
  error: null,
  load: () => {
    if (get().providers !== null) return Promise.resolve()
    loading ??= (async () => {
      const bridge = readBridge()
      try {
        const providers = bridge?.getProviders ? await bridge.getProviders() : []
        set({ providers, error: null })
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
      const bridge = readBridge()
      set({ refreshing: true })
      try {
        const providers = bridge?.refreshProviders ? await bridge.refreshProviders() : []
        set({ providers, error: null })
      } catch (cause) {
        console.error(LOAD_ERROR, cause)
        set({ error: LOAD_ERROR })
      } finally {
        set({ refreshing: false })
        refreshing = null
      }
    })()
    return refreshing
  }
}))
