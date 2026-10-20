/**
 * The GitHub credential as Settings → Source control shows it: where it comes
 * from and whose account it is. A token typed here goes straight to the main
 * process (which encrypts it); only the status ever comes back.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge, GitHubAuthStatus } from '@shared/contracts'
import { ipcErrorMessage } from './projectsStore'

type SourceControlBridge = Pick<
  DesktopBridge,
  'getGitHubAuthStatus' | 'setGitHubToken' | 'clearGitHubToken'
>

export interface SourceControlState {
  /** `null` until the first status arrives. */
  readonly gitHub: GitHubAuthStatus | null
  readonly checking: boolean
  readonly saving: boolean
  readonly error: string | null
  /** Reads the status once. */
  load: () => Promise<void>
  /** Reads the status again (a `gh auth login` or a new `GH_TOKEN` since). */
  refresh: () => Promise<void>
  /** Saves a token; rejects (and sets `error`) when the main process refuses it. */
  saveToken: (token: string) => Promise<void>
  clearToken: () => Promise<void>
}

const DESKTOP_ONLY = 'GitHub is only available in the desktop app.'

export function createSourceControlStore(
  readBridge: () => Partial<SourceControlBridge> | undefined
): UseBoundStore<StoreApi<SourceControlState>> {
  let checking: Promise<void> | null = null

  return create<SourceControlState>()((set, get) => {
    const check = (): Promise<void> => {
      checking ??= (async () => {
        set({ checking: true })
        try {
          const read = readBridge()?.getGitHubAuthStatus
          if (!read) throw new Error(DESKTOP_ONLY)
          set({ gitHub: await read(), error: null })
        } catch (cause) {
          set({ error: ipcErrorMessage(cause) })
        } finally {
          set({ checking: false })
          checking = null
        }
      })()
      return checking
    }

    const mutate = async (
      run: (bridge: Partial<SourceControlBridge>) => Promise<GitHubAuthStatus> | undefined
    ): Promise<void> => {
      set({ saving: true })
      try {
        const bridge = readBridge()
        const pending = bridge ? run(bridge) : undefined
        if (!pending) throw new Error(DESKTOP_ONLY)
        set({ gitHub: await pending, error: null })
      } catch (cause) {
        set({ error: ipcErrorMessage(cause) })
        throw cause
      } finally {
        set({ saving: false })
      }
    }

    return {
      gitHub: null,
      checking: false,
      saving: false,
      error: null,
      load: () => (get().gitHub !== null ? Promise.resolve() : check()),
      refresh: () => check(),
      saveToken: (token) => mutate((bridge) => bridge.setGitHubToken?.(token)),
      clearToken: () => mutate((bridge) => bridge.clearGitHubToken?.())
    }
  })
}

function readWindowBridge(): Partial<SourceControlBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useSourceControlStore = createSourceControlStore(readWindowBridge)
