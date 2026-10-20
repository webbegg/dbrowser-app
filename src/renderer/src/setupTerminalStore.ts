/**
 * Onboarding's inline install and sign-in terminals, one per provider. The
 * shells live in the main process (`setup-<provider>` sessions): this store
 * only names the provider and the action, and main types the vendor command
 * at the prompt for the user to review and run.
 *
 * - `open` shows a provider's terminal; its mounted view `attach`es, which
 *   opens the session (or re-attaches to the running one) and replays it.
 * - Events of a terminal are dropped while its open is in flight, as in
 *   `terminalStore`: the snapshot already holds them.
 * - When the shell exits, or the user closes the terminal, the session is
 *   ended in main and the provider is re-probed, so its card shows whether
 *   the install or sign-in worked. Reopening waits for that close first.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import type { ServerProviderKind } from '@shared/contracts/provider'
import {
  MAX_TERMINAL_WRITE_LENGTH,
  isSetupTerminalId,
  setupTerminalId,
  type SetupTerminalAction,
  type TerminalSnapshot
} from '@shared/contracts/terminal'
import { ipcErrorMessage } from './projectsStore'
import { useProvidersStore } from './providersStore'
import {
  applyTerminalEvent,
  applyTerminalSnapshot,
  splitTerminalWrite
} from './terminalStore.logic'
import type { TerminalTab, TerminalTabStatus } from './terminalStore.logic'
import type { TerminalViewHandle } from './terminalStore'

export type SetupTerminalBridge = Pick<
  DesktopBridge,
  'openSetupTerminal' | 'writeTerminal' | 'resizeTerminal' | 'closeTerminal' | 'onTerminalEvent'
>

export interface SetupTerminal {
  readonly terminalId: string
  readonly action: SetupTerminalAction
  /** `starting` until the shell printed something, then `running`; `exited` when it failed to start. */
  readonly status: TerminalTabStatus
  /** Why the shell could not start. */
  readonly error: string | null
}

export interface SetupTerminalAttachInput {
  readonly provider: ServerProviderKind
  readonly cols: number
  readonly rows: number
}

export interface SetupTerminalState {
  readonly terminals: Readonly<Partial<Record<ServerProviderKind, SetupTerminal>>>
  /** Shows the provider's terminal for `action`; does nothing while one is shown. */
  open: (provider: ServerProviderKind, action: SetupTerminalAction) => void
  /** Opens (or re-attaches to) the session for `view`; returns the detach function. */
  attach: (input: SetupTerminalAttachInput, view: TerminalViewHandle) => () => void
  write: (provider: ServerProviderKind, data: string) => void
  resize: (provider: ServerProviderKind, cols: number, rows: number) => void
  /** Hides the terminal, ends its session and re-probes the provider. */
  close: (provider: ServerProviderKind) => Promise<void>
  /** Closes every setup terminal (the wizard went away). */
  closeAll: () => Promise<void>
}

/** The tab fields the shared terminal helpers fold snapshots and events into. */
function asTab(terminal: SetupTerminal): TerminalTab {
  return {
    terminalId: terminal.terminalId,
    title: '',
    status: terminal.status,
    exitCode: null,
    error: terminal.error,
    generation: 0
  }
}

export function createSetupTerminalStore(
  readBridge: () => Partial<SetupTerminalBridge> | undefined,
  options: { readonly refreshProvider?: (provider: ServerProviderKind) => Promise<void> } = {}
): UseBoundStore<StoreApi<SetupTerminalState>> {
  const refreshProvider =
    options.refreshProvider ??
    ((provider: ServerProviderKind) => useProvidersStore.getState().refreshProvider(provider))
  /** The mounted view of each provider's terminal. */
  const views = new Map<ServerProviderKind, TerminalViewHandle>()
  /** Opens in flight per terminal id; its events are dropped meanwhile. */
  const opening = new Map<string, number>()
  /** Sessions still ending in main; reopening waits for them. */
  const closing = new Map<ServerProviderKind, Promise<void>>()
  let subscribed = false

  const bridge = (): Partial<SetupTerminalBridge> => readBridge() ?? {}

  return create<SetupTerminalState>()((set, get) => {
    const update = (
      provider: ServerProviderKind,
      change: (terminal: SetupTerminal) => SetupTerminal
    ): void => {
      const current = get().terminals[provider]
      if (!current) return
      const next = change(current)
      if (next !== current)
        set((state) => ({ terminals: { ...state.terminals, [provider]: next } }))
    }

    const fold = (terminal: SetupTerminal, tab: TerminalTab): SetupTerminal =>
      tab.status === terminal.status && tab.error === terminal.error
        ? terminal
        : { ...terminal, status: tab.status, error: tab.error }

    const providerOf = (terminalId: string): ServerProviderKind | null => {
      for (const [provider, terminal] of Object.entries(get().terminals)) {
        if (terminal?.terminalId === terminalId) return provider as ServerProviderKind
      }
      return null
    }

    const ensureSubscribed = (): void => {
      const onTerminalEvent = bridge().onTerminalEvent
      if (subscribed || !onTerminalEvent) return
      subscribed = true
      onTerminalEvent((event) => {
        if (!isSetupTerminalId(event.terminalId) || opening.has(event.terminalId)) return
        const provider = providerOf(event.terminalId)
        if (!provider) return
        if (event.type === 'exited') {
          void get().close(provider)
          return
        }
        if (event.type === 'output') views.get(provider)?.write(event.data)
        update(provider, (terminal) => fold(terminal, applyTerminalEvent(asTab(terminal), event)))
      })
    }

    return {
      terminals: {},

      open: (provider, action) => {
        ensureSubscribed()
        if (get().terminals[provider]) return
        set((state) => ({
          terminals: {
            ...state.terminals,
            [provider]: {
              terminalId: setupTerminalId(provider),
              action,
              status: 'starting',
              error: null
            }
          }
        }))
      },

      attach: ({ provider, cols, rows }, view) => {
        ensureSubscribed()
        let detached = false
        const terminal = get().terminals[provider]
        if (!terminal) return () => {}
        const { terminalId, action } = terminal
        opening.set(terminalId, (opening.get(terminalId) ?? 0) + 1)
        const settle = (): void => {
          const count = (opening.get(terminalId) ?? 1) - 1
          if (count > 0) opening.set(terminalId, count)
          else opening.delete(terminalId)
        }
        const closedMeanwhile = (): boolean => get().terminals[provider] === undefined
        const openSession = (): Promise<TerminalSnapshot> => {
          const openSetupTerminal = bridge().openSetupTerminal
          return openSetupTerminal
            ? openSetupTerminal({ provider, action, cols, rows })
            : Promise.reject(new Error('Agent setup is only available in the desktop app.'))
        }
        // A session still ending in main would be re-attached to, then forgotten.
        const pendingClose = closing.get(provider)
        const request = pendingClose ? pendingClose.then(openSession) : openSession()
        request.then(
          (snapshot) => {
            settle()
            if (detached || closedMeanwhile()) return
            // Its exit event was dropped while the open was in flight: end it like a live exit.
            if (snapshot.status === 'exited') {
              void get().close(provider)
              return
            }
            update(provider, (entry) => fold(entry, applyTerminalSnapshot(asTab(entry), snapshot)))
            views.set(provider, view)
            view.onSnapshot(snapshot)
          },
          (cause: unknown) => {
            settle()
            if (detached || closedMeanwhile()) return
            update(provider, (entry) => ({
              ...entry,
              status: 'exited',
              error: ipcErrorMessage(cause)
            }))
          }
        )
        return () => {
          detached = true
          if (views.get(provider) === view) views.delete(provider)
        }
      },

      write: (provider, data) => {
        const terminal = get().terminals[provider]
        const writeTerminal = bridge().writeTerminal
        if (!terminal || !writeTerminal) return
        for (const chunk of splitTerminalWrite(data, MAX_TERMINAL_WRITE_LENGTH)) {
          writeTerminal({ terminalId: terminal.terminalId, data: chunk })
        }
      },

      resize: (provider, cols, rows) => {
        const terminal = get().terminals[provider]
        if (terminal) bridge().resizeTerminal?.({ terminalId: terminal.terminalId, cols, rows })
      },

      close: async (provider) => {
        const terminal = get().terminals[provider]
        if (!terminal) return
        views.delete(provider)
        set((state) => {
          const terminals = { ...state.terminals }
          delete terminals[provider]
          return { terminals }
        })
        const ending = (async () => {
          try {
            await bridge().closeTerminal?.({ terminalId: terminal.terminalId })
          } catch (cause) {
            console.warn('Could not close the setup terminal.', cause)
          }
        })()
        closing.set(provider, ending)
        await ending
        if (closing.get(provider) === ending) closing.delete(provider)
        await refreshProvider(provider)
      },

      closeAll: async () => {
        const providers = Object.keys(get().terminals) as ServerProviderKind[]
        await Promise.all(providers.map((provider) => get().close(provider)))
      }
    }
  })
}

function readDesktopBridge(): Partial<SetupTerminalBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useSetupTerminalStore = createSetupTerminalStore(readDesktopBridge)
