/**
 * dbrowser's MCP server between the renderer and the main process. Main runs
 * the server (streamable HTTP on `127.0.0.1`, bearer token) for coding agents;
 * the renderer only reads its status, asks for a new token, and reports which
 * project is on screen so tools can default to it. The token never crosses
 * IPC: main keeps it and hands it to the agent registration itself.
 *
 * Main also pushes which projects an agent is driving (a Playwright session
 * is connected to their browser), for the titlebar indicator. The push
 * carries project ids only, never the CDP URL or its token.
 */

/** Longest accepted project id (matches the other project inputs). */
export const MAX_MCP_PROJECT_ID_LENGTH = 200

export type McpServerState = 'starting' | 'running' | 'failed' | 'stopped'

/**
 * The server's state; `url` and `port` while running, `error` once failed.
 * `stopped` once it was closed (the app is quitting); it does not restart.
 */
export interface McpServerStatus {
  readonly state: McpServerState
  /** `http://127.0.0.1:<port>/mcp`. */
  readonly url?: string
  readonly port?: number
  readonly error?: string
}

/** The most project ids a driving snapshot may carry. */
export const MAX_MCP_DRIVING_PROJECTS = 1_000

/** The projects whose browser an agent is driving now. */
export interface McpDrivingSnapshot {
  readonly projectIds: ReadonlyArray<string>
}

/** The project the window shows, or `null` outside a project. */
export interface McpActiveProjectInput {
  readonly projectId: string | null
}

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function decodeMcpActiveProjectInput(value: unknown): McpActiveProjectInput | null {
  if (!isRecord(value)) return null
  const { projectId } = value
  if (projectId === null) return { projectId: null }
  if (
    typeof projectId !== 'string' ||
    projectId.length === 0 ||
    projectId.length > MAX_MCP_PROJECT_ID_LENGTH
  ) {
    return null
  }
  return { projectId }
}

function isProjectId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_MCP_PROJECT_ID_LENGTH
}

export function decodeMcpDrivingSnapshot(value: unknown): McpDrivingSnapshot | null {
  if (!isRecord(value)) return null
  const { projectIds } = value
  if (
    !Array.isArray(projectIds) ||
    projectIds.length > MAX_MCP_DRIVING_PROJECTS ||
    !projectIds.every(isProjectId)
  ) {
    return null
  }
  return { projectIds: [...projectIds] }
}
