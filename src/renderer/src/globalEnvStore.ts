/**
 * The global secrets as Settings → Environment shows them: their keys
 * (never values), whether the OS offers encryption, each secret's action in
 * flight and its last failure.
 *
 * Every write answers a fresh snapshot, which replaces the current one. A
 * read only applies when no write is in flight and none started after it
 * was requested, so an older read never undoes a write.
 *
 * Secret values never enter this store: `revealSecret` hands the value to
 * the caller, which keeps it only while it is shown. Errors carry main's
 * message, which never quotes a value.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import { decodeGlobalEnvSnapshot, type GlobalEnvSnapshot } from '@shared/contracts/projectEnv'
import { ipcErrorMessage } from './projectsStore'

export type GlobalEnvBridge = Pick<
  DesktopBridge,
  'getGlobalEnv' | 'setGlobalSecret' | 'deleteGlobalSecret' | 'revealGlobalSecret'
>

export interface GlobalEnvState {
  /** `null` until the first snapshot arrives. */
  readonly snapshot: GlobalEnvSnapshot | null
  readonly loadError: string | null
  /** Keys with an action in flight (one entry per action). */
  readonly pending: readonly string[]
  /** Why the last action on a key failed. */
  readonly errors: Readonly<Record<string, string>>
  /** Reads the snapshot (the group mounted, or the window regained focus). */
  load: () => Promise<void>
  setSecret: (key: string, value: string) => Promise<void>
  deleteSecret: (key: string) => Promise<void>
  /** The secret's value for the caller to show; never stored here. `null` when it is gone. */
  revealSecret: (key: string) => Promise<string | null>
}

const UNAVAILABLE = 'Global secrets are only available in the desktop app.'
const MALFORMED = 'The app answered unreadable global secrets.'

function decode(value: unknown): GlobalEnvSnapshot {
  const snapshot = decodeGlobalEnvSnapshot(value)
  if (!snapshot) throw new Error(MALFORMED)
  return snapshot
}

export function createGlobalEnvStore(
  readBridge: () => Partial<GlobalEnvBridge> | undefined
): UseBoundStore<StoreApi<GlobalEnvState>> {
  let ticks = 0
  /** The tick of the latest write started. */
  let lastWriteAt = 0
  let writesInFlight = 0

  const method = <K extends keyof GlobalEnvBridge>(name: K): GlobalEnvBridge[K] => {
    const found = readBridge()?.[name]
    if (!found) throw new Error(UNAVAILABLE)
    return found
  }

  return create<GlobalEnvState>()((set) => {
    const write = async (key: string, call: () => Promise<unknown>): Promise<void> => {
      lastWriteAt = ++ticks
      writesInFlight += 1
      set((state) => {
        const errors = { ...state.errors }
        delete errors[key]
        return { errors, pending: [...state.pending, key] }
      })
      try {
        set({ snapshot: decode(await call()), loadError: null })
      } catch (cause) {
        const message = ipcErrorMessage(cause)
        set((state) => ({ errors: { ...state.errors, [key]: message } }))
        throw new Error(message)
      } finally {
        writesInFlight -= 1
        set((state) => {
          const index = state.pending.indexOf(key)
          return index < 0 ? state : { pending: state.pending.filter((_, at) => at !== index) }
        })
      }
    }

    return {
      snapshot: null,
      loadError: null,
      pending: [],
      errors: {},

      load: async () => {
        const requestedAt = ++ticks
        try {
          const snapshot = decode(await method('getGlobalEnv')())
          // A write started since answers a newer snapshot of its own.
          if (writesInFlight > 0 || lastWriteAt > requestedAt) return
          set({ snapshot, loadError: null })
        } catch (cause) {
          console.warn('Could not read the global secrets.', cause)
          if (lastWriteAt > requestedAt) return
          set({ loadError: ipcErrorMessage(cause) })
        }
      },

      setSecret: (key, value) => write(key, () => method('setGlobalSecret')({ key, value })),

      deleteSecret: (key) => write(key, () => method('deleteGlobalSecret')({ key })),

      revealSecret: async (key) => {
        try {
          const value: unknown = await method('revealGlobalSecret')({ key })
          return typeof value === 'string' ? value : null
        } catch (cause) {
          throw new Error(ipcErrorMessage(cause))
        }
      }
    }
  })
}

function readDesktopBridge(): Partial<GlobalEnvBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useGlobalEnvStore = createGlobalEnvStore(readDesktopBridge)
