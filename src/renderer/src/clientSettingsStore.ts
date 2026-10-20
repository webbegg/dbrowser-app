/**
 * Renderer copy of the main-process client settings (`<userData>/settings.json`).
 * The first-run gate waits for `hydrate`; onboarding writes go through the
 * desktop bridge and the store keeps whatever the main process saved.
 */
import { create } from 'zustand'

import type { ClientSettings, DesktopBridge } from '@shared/contracts'
import { DEFAULT_CLIENT_SETTINGS } from '@shared/contracts/settings'
import type { SettingsHydrationStatus } from '@renderer/onboarding/firstRun.logic'

interface ClientSettingsState {
  readonly status: SettingsHydrationStatus
  readonly settings: ClientSettings | null
  hydrate: () => Promise<void>
  /** Rejects when the main process could not save; the previous settings stay. */
  setOnboardingCompleted: (completed: boolean) => Promise<void>
}

function readBridge(): Partial<DesktopBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useClientSettingsStore = create<ClientSettingsState>()((set, get) => ({
  status: 'pending',
  settings: null,
  hydrate: async () => {
    const bridge = readBridge()
    if (!bridge?.getClientSettings) {
      // Outside Electron (e.g. a plain browser preview) there is nothing to read.
      set({ status: 'ready', settings: get().settings ?? DEFAULT_CLIENT_SETTINGS })
      return
    }
    set({ status: 'pending' })
    try {
      set({ status: 'ready', settings: await bridge.getClientSettings() })
    } catch (cause) {
      console.error('Could not read the desktop settings.', cause)
      set({ status: 'failed' })
    }
  },
  setOnboardingCompleted: async (completed) => {
    const bridge = readBridge()
    if (!bridge?.setOnboardingCompleted) {
      const current = get().settings ?? DEFAULT_CLIENT_SETTINGS
      set({
        settings: {
          ...current,
          onboardingCompletedAt: completed ? new Date().toISOString() : null
        }
      })
      return
    }
    set({ settings: await bridge.setOnboardingCompleted(completed) })
  }
}))
