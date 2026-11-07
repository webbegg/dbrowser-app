/**
 * The agent panel beside the rail: a terminal running Claude in the active
 * workspace. The shell lives in the main process (`CLAUDE_AGENT_TERMINAL_ID`);
 * this store names the workspace and the size, and main checks the
 * workspace, starts the shell in its folder and starts Claude in it.
 *
 * - `toggle` shows or hides the panel; its mounted view `attach`es, which
 *   opens the session (or re-attaches to the running one) and replays it.
 *   Hiding only unmounts the view: the session keeps running.
 * - Events of the session are dropped while its open is in flight, as in
 *   `terminalStore`: the snapshot already holds them.
 * - Switching workspace ends the session in main with the workspace's other
 *   shells; showing the panel for another workspace starts over.
 * - Only the width is kept across launches: a relaunch never starts the agent.
 * - Showing the panel (any way) brings it to the front of the window's panels
 *   (`workspaceLayoutStore`); toggling a panel that is shown but hidden for
 *   lack of room brings it forward instead of hiding it.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import {
  CLAUDE_AGENT_TERMINAL_ID,
  MAX_TERMINAL_WRITE_LENGTH,
  type TerminalSnapshot
} from '@shared/contracts/terminal'
import { ipcErrorMessage } from './projectsStore'
import type { TerminalViewHandle } from './terminalStore'
import {
  applyTerminalEvent,
  applyTerminalSnapshot,
  splitTerminalWrite,
  type TerminalTab
} from './terminalStore.logic'
import {
  isPanelHiddenForSpace,
  registerWorkspacePanel,
  useWorkspaceLayoutStore
} from './workspaceLayoutStore'

export type AgentPanelBridge = Pick<
  DesktopBridge,
  'openAgentTerminal' | 'writeTerminal' | 'resizeTerminal' | 'onTerminalEvent'
>

export const AGENT_PANEL_WIDTH_STORAGE_KEY = 'dbrowser:agent-panel-width:v1'
export const DEFAULT_AGENT_PANEL_WIDTH = 420
export const MIN_AGENT_PANEL_WIDTH = 280
export const MAX_AGENT_PANEL_WIDTH = 900

/** The agent session of a workspace, folded like a drawer tab. */
export interface AgentSession extends TerminalTab {
  readonly projectId: string
  /**
   * Main opened this session for a view that is still attached. Only then
   * does a prompt reach the shell of this workspace, so prompts wait for it.
   */
  readonly attached: boolean
}

export interface AgentPanelAttachInput {
  readonly projectId: string
  readonly cols: number
  readonly rows: number
}

export interface AgentPanelState {
  /** The workspace whose panel is shown; `null` while hidden. */
  readonly openFor: string | null
  readonly session: AgentSession | null
  readonly width: number
  /** Shows the workspace's panel, or hides it. */
  toggle: (projectId: string) => void
  /**
   * Shows the workspace's panel; already shown, it stays shown with its
   * session, unless that session ended, which a fresh one replaces.
   */
  show: (projectId: string) => void
  /**
   * Shows the workspace's panel and submits `prompt` to its agent once the
   * session is attached. One prompt waits at a time: asking again before
   * the session attaches replaces it, so it is never sent twice.
   */
  sendPrompt: (projectId: string, prompt: string) => void
  hide: () => void
  /** Opens (or re-attaches to) the session for `view`; returns the detach function. */
  attach: (input: AgentPanelAttachInput, view: TerminalViewHandle) => () => void
  write: (data: string) => void
  resize: (cols: number, rows: number) => void
  /** Starts a fresh shell after the last one exited (its view re-attaches). */
  restart: () => void
  /** Clamped to the panel's bounds and saved. */
  setWidth: (width: number) => void
}

export function clampAgentPanelWidth(width: number): number {
  const safe = Number.isFinite(width) ? Math.round(width) : DEFAULT_AGENT_PANEL_WIDTH
  return Math.min(Math.max(safe, MIN_AGENT_PANEL_WIDTH), MAX_AGENT_PANEL_WIDTH)
}

function readSavedWidth(): number {
  try {
    const saved = globalThis.localStorage?.getItem(AGENT_PANEL_WIDTH_STORAGE_KEY)
    return saved ? clampAgentPanelWidth(Number(saved)) : DEFAULT_AGENT_PANEL_WIDTH
  } catch {
    return DEFAULT_AGENT_PANEL_WIDTH
  }
}

function saveWidth(width: number): void {
  try {
    globalThis.localStorage?.setItem(AGENT_PANEL_WIDTH_STORAGE_KEY, String(width))
  } catch {
    // Storage may be unavailable (private mode); the width resets next launch.
  }
}

function freshSession(projectId: string, generation: number): AgentSession {
  return {
    projectId,
    terminalId: CLAUDE_AGENT_TERMINAL_ID,
    title: 'Claude',
    status: 'starting',
    exitCode: null,
    error: null,
    generation,
    attached: false
  }
}

/**
 * The prompt as one line ended by a carriage return, which is Enter in the
 * Claude TUI: a line break inside it would submit only its first part.
 */
export function agentPromptInput(prompt: string): string {
  return `${prompt.replace(/\s*[\r\n]+\s*/g, ' ').trim()}\r`
}

export function createAgentPanelStore(
  readBridge: () => Partial<AgentPanelBridge> | undefined
): UseBoundStore<StoreApi<AgentPanelState>> {
  let view: TerminalViewHandle | null = null
  /** Opens in flight; the session's events are dropped meanwhile. */
  let opening = 0
  let subscribed = false
  /** The prompt waiting for its session (by generation) to attach. */
  let pending: {
    readonly projectId: string
    readonly generation: number
    readonly input: string
  } | null = null

  const bridge = (): Partial<AgentPanelBridge> => readBridge() ?? {}

  return create<AgentPanelState>()((set, get) => {
    const update = (projectId: string, change: (session: AgentSession) => AgentSession): void => {
      const current = get().session
      if (!current || current.projectId !== projectId) return
      const next = change(current)
      if (next !== current) set({ session: next })
    }

    const ensureSubscribed = (): void => {
      const onTerminalEvent = bridge().onTerminalEvent
      if (subscribed || !onTerminalEvent) return
      subscribed = true
      onTerminalEvent((event) => {
        const session = get().session
        if (event.terminalId !== CLAUDE_AGENT_TERMINAL_ID || opening > 0 || !session) return
        if (event.type === 'output') view?.write(event.data)
        update(session.projectId, (entry) => ({ ...entry, ...applyTerminalEvent(entry, event) }))
      })
    }

    /** Submits the waiting prompt if its session is the attached, live one. */
    const flushPending = (): void => {
      const session = get().session
      if (!pending || !session?.attached || session.status === 'exited') return
      const { projectId, generation, input } = pending
      pending = null
      if (session.projectId === projectId && session.generation === generation) get().write(input)
    }

    return {
      openFor: null,
      session: null,
      width: readSavedWidth(),

      toggle: (projectId) => {
        if (get().openFor !== projectId) get().show(projectId)
        else if (isPanelHiddenForSpace('agent', projectId)) {
          useWorkspaceLayoutStore.getState().bringToFront('agent')
        } else get().hide()
      },

      show: (projectId) => {
        ensureSubscribed()
        useWorkspaceLayoutStore.getState().bringToFront('agent')
        const { openFor, session } = get()
        // Another workspace's agent, or one that ended (a workspace switch
        // ends it with the other shells), is replaced by a fresh one.
        const reusable = session?.projectId === projectId && session.status !== 'exited'
        if (openFor === projectId && reusable) return
        set({
          openFor: projectId,
          session: reusable ? session : freshSession(projectId, (session?.generation ?? 0) + 1)
        })
      },

      sendPrompt: (projectId, prompt) => {
        get().show(projectId)
        const session = get().session
        if (!session) return
        pending = { projectId, generation: session.generation, input: agentPromptInput(prompt) }
        flushPending()
      },

      hide: () => {
        pending = null
        set({ openFor: null })
      },

      attach: ({ projectId, cols, rows }, nextView) => {
        ensureSubscribed()
        let detached = false
        const session = get().session
        if (!session || session.projectId !== projectId) return () => {}
        const { generation } = session
        opening += 1
        const stale = (): boolean =>
          detached ||
          get().session?.projectId !== projectId ||
          get().session?.generation !== generation
        const openAgentTerminal = bridge().openAgentTerminal
        const request: Promise<TerminalSnapshot> = openAgentTerminal
          ? openAgentTerminal({ projectId, cols, rows })
          : Promise.reject(new Error('The agent is only available in the desktop app.'))
        request.then(
          (snapshot) => {
            opening -= 1
            if (stale()) return
            update(projectId, (entry) => ({
              ...entry,
              ...applyTerminalSnapshot(entry, snapshot),
              attached: true
            }))
            view = nextView
            nextView.onSnapshot(snapshot)
            flushPending()
          },
          (cause: unknown) => {
            opening -= 1
            if (stale()) return
            pending = null
            update(projectId, (entry) => ({
              ...entry,
              status: 'exited',
              error: ipcErrorMessage(cause)
            }))
          }
        )
        return () => {
          detached = true
          if (view !== nextView) return
          view = null
          update(projectId, (entry) =>
            entry.generation === generation && entry.attached
              ? { ...entry, attached: false }
              : entry
          )
        }
      },

      write: (data) => {
        const writeTerminal = bridge().writeTerminal
        if (!get().session || !writeTerminal) return
        for (const chunk of splitTerminalWrite(data, MAX_TERMINAL_WRITE_LENGTH)) {
          writeTerminal({ terminalId: CLAUDE_AGENT_TERMINAL_ID, data: chunk })
        }
      },

      resize: (cols, rows) => {
        if (get().session) {
          bridge().resizeTerminal?.({ terminalId: CLAUDE_AGENT_TERMINAL_ID, cols, rows })
        }
      },

      restart: () => {
        const session = get().session
        if (session) set({ session: freshSession(session.projectId, session.generation + 1) })
      },

      setWidth: (width) => {
        const next = clampAgentPanelWidth(width)
        saveWidth(next)
        if (next !== get().width) set({ width: next })
      }
    }
  })
}

function readDesktopBridge(): Partial<AgentPanelBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useAgentPanelStore = createAgentPanelStore(readDesktopBridge)

registerWorkspacePanel('agent', (projectId) => ({
  open: useAgentPanelStore.getState().openFor === projectId,
  width: useAgentPanelStore.getState().width,
  minWidth: MIN_AGENT_PANEL_WIDTH,
  maxWidth: MAX_AGENT_PANEL_WIDTH
}))
