// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The loopback servers listening on the machine, as main discovers them, for
 * the browser's empty state and URL bar.
 *
 * Main scans only while a window retains discovery, so parts of the window
 * retain it while they show servers (`useLocalServers(active)`); the store
 * holds one main retain for all of them, releases it when the last one lets
 * go, and drops the list then (an old list may name servers long gone). One
 * lazy `onLocalServers` subscription follows the pushes, decoded.
 *
 * Upstream: `useDiscoveredLocalServers` and `portDiscoveryState` of t3code
 * (`apps/web/src/components/preview/useDiscoveredLocalServers.ts`,
 * `apps/web/src/portDiscoveryState.ts`), without configured URLs.
 */
import { useEffect, useMemo } from 'react'
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import {
  decodeLocalServersSnapshot,
  type DiscoveredLocalServer
} from '@shared/contracts/localServers'
import { useDevServerStore } from './devServerStore'
import { otherLocalServers } from './localServersStore.logic'

export type LocalServersBridge = Pick<
  DesktopBridge,
  'retainLocalServers' | 'releaseLocalServers' | 'onLocalServers'
>

export interface LocalServersStoreState {
  /** Sorted by port; empty while nothing retains discovery. */
  readonly servers: readonly DiscoveredLocalServer[]
  /** Wants the list until the returned release runs (once; later calls do nothing). */
  retain: () => () => void
}

const EMPTY: readonly DiscoveredLocalServer[] = Object.freeze([])

export function createLocalServersStore(
  readBridge: () => Partial<LocalServersBridge> | undefined
): UseBoundStore<StoreApi<LocalServersStoreState>> {
  let retains = 0
  let subscribed = false

  const bridge = (): Partial<LocalServersBridge> => readBridge() ?? {}

  return create<LocalServersStoreState>()((set) => {
    const ensureSubscribed = (): void => {
      const onLocalServers = bridge().onLocalServers
      if (subscribed || !onLocalServers) return
      subscribed = true
      onLocalServers((raw) => {
        // A push that raced the last release names servers nobody follows.
        if (retains === 0) return
        const snapshot = decodeLocalServersSnapshot(raw)
        if (!snapshot) {
          console.warn('Ignored a malformed local server list.')
          return
        }
        set({ servers: snapshot.servers })
      })
    }

    return {
      servers: EMPTY,

      retain: () => {
        retains += 1
        if (retains === 1) {
          ensureSubscribed()
          void bridge()
            .retainLocalServers?.()
            .catch((cause: unknown) => console.warn('Could not look for local servers.', cause))
        }
        let released = false
        return () => {
          if (released) return
          released = true
          retains -= 1
          if (retains > 0) return
          set({ servers: EMPTY })
          void bridge()
            .releaseLocalServers?.()
            .catch((cause: unknown) =>
              console.warn('Could not stop looking for local servers.', cause)
            )
        }
      }
    }
  })
}

function readDesktopBridge(): Partial<LocalServersBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useLocalServersStore = createLocalServersStore(readDesktopBridge)

/** The discovered servers, retained while `active`; empty otherwise. */
export function useLocalServers(active: boolean): readonly DiscoveredLocalServer[] {
  const retain = useLocalServersStore((state) => state.retain)
  const servers = useLocalServersStore((state) => state.servers)
  useEffect(() => (active ? retain() : undefined), [active, retain])
  return active ? servers : EMPTY
}

/**
 * The discovered servers a project's browser offers while `active`: all but
 * the project's own running dev server, which the browser offers (and
 * loads) by itself.
 */
export function useProjectLocalServers(
  projectId: string,
  active: boolean
): readonly DiscoveredLocalServer[] {
  const servers = useLocalServers(active)
  const devServerUrl = useDevServerStore((state) => {
    const devServer = state.projects[projectId]?.state
    return devServer?.status === 'running' ? devServer.url : null
  })
  return useMemo(() => otherLocalServers(servers, devServerUrl), [servers, devServerUrl])
}
