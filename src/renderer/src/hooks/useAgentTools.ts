/**
 * Settings → Agent tools state: the MCP server's status and each agent's
 * registration, read from main, and the actions main runs (register,
 * re-register, remove, a new token). Only statuses cross the bridge, never
 * the token.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import type {
  McpAgentAction,
  McpAgentActionResult,
  McpAgentId,
  McpAgentRegistration,
  McpServerStatus
} from '@shared/contracts/mcp'

type AgentToolsBridge = Pick<
  DesktopBridge,
  'getMcpServerStatus' | 'getMcpAgentRegistrations' | 'regenerateMcpToken' | 'applyMcpAgentAction'
>

export interface AgentToolsState {
  /** `null` until the first status arrives. */
  readonly server: McpServerStatus | null
  readonly agents: ReadonlyArray<McpAgentRegistration> | null
  readonly checking: boolean
  /** The action running now (`<agent>:<action>` or `token`), or `null`. */
  readonly busy: string | null
  readonly error: string | null
  /** Reads the server status and the registrations again. */
  refresh: () => Promise<void>
  /** Runs one agent action; resolves with main's result, rejects when the bridge fails. */
  apply: (agent: McpAgentId, action: McpAgentAction) => Promise<McpAgentActionResult>
  /** Replaces the server's token, then reads the registrations again. */
  regenerateToken: () => Promise<void>
}

const DESKTOP_ONLY = 'Agent tools are only available in the desktop app.'

/** The message of a rejected bridge call, without Electron's IPC prefix. */
export function agentToolsErrorMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : ''
  return (
    message.replace(/^Error invoking remote method '[^']*': /, '').replace(/^\w*Error: /, '') ||
    'An error occurred.'
  )
}

export function createAgentToolsStore(
  readBridge: () => Partial<AgentToolsBridge> | undefined
): UseBoundStore<StoreApi<AgentToolsState>> {
  const requireBridge = (): Partial<AgentToolsBridge> => {
    const bridge = readBridge()
    if (!bridge) throw new Error(DESKTOP_ONLY)
    return bridge
  }

  return create<AgentToolsState>()((set, get) => ({
    server: null,
    agents: null,
    checking: false,
    busy: null,
    error: null,

    refresh: async () => {
      set({ checking: true })
      try {
        const bridge = requireBridge()
        if (!bridge.getMcpServerStatus || !bridge.getMcpAgentRegistrations) {
          throw new Error(DESKTOP_ONLY)
        }
        const [server, agents] = await Promise.all([
          bridge.getMcpServerStatus(),
          bridge.getMcpAgentRegistrations()
        ])
        set({ server, agents, error: null })
      } catch (cause) {
        set({ error: agentToolsErrorMessage(cause) })
      } finally {
        set({ checking: false })
      }
    },

    apply: async (agent, action) => {
      const run = requireBridge().applyMcpAgentAction
      if (!run) throw new Error(DESKTOP_ONLY)
      set({ busy: `${agent}:${action}` })
      try {
        const result = await run({ agent, action })
        set((state) => ({
          agents: (state.agents ?? []).some((item) => item.agent === agent)
            ? (state.agents ?? []).map((item) =>
                item.agent === agent ? result.registration : item
              )
            : [...(state.agents ?? []), result.registration]
        }))
        return result
      } finally {
        set({ busy: null })
      }
    },

    regenerateToken: async () => {
      const regenerate = requireBridge().regenerateMcpToken
      if (!regenerate) throw new Error(DESKTOP_ONLY)
      set({ busy: 'token' })
      try {
        set({ server: await regenerate() })
      } finally {
        set({ busy: null })
      }
      await get().refresh()
    }
  }))
}

function readDesktopBridge(): Partial<AgentToolsBridge> | undefined {
  return (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const useAgentToolsStore = createAgentToolsStore(readDesktopBridge)
