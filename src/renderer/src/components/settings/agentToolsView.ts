/**
 * What Settings → Agent tools shows for the MCP server and each agent's
 * registration: a tone for the status dot, a summary, an optional detail,
 * and the actions the row offers. Pure, so the rules are tested apart from
 * the component.
 */
import type {
  McpAgentAction,
  McpAgentId,
  McpAgentRegistration,
  McpServerStatus
} from '@shared/contracts/mcp'

export type AgentToolsTone = 'success' | 'warning' | 'error' | 'muted'

export interface AgentToolsRowView {
  readonly tone: AgentToolsTone
  readonly summary: string
  readonly detail?: string
}

export interface AgentRowView extends AgentToolsRowView {
  readonly name: string
  readonly actions: McpAgentAction[]
}

export const AGENT_NAMES: Record<McpAgentId, string> = { claude: 'Claude Code', codex: 'Codex' }

export const AGENT_ACTION_LABELS: Record<McpAgentAction, string> = {
  register: 'Register',
  reregister: 'Re-register',
  remove: 'Remove'
}

/** Where each agent keeps the connection, shown under its row. */
export const AGENT_TOKEN_NOTES: Record<McpAgentId, string> = {
  claude: 'Claude Code keeps the URL and token in plain text in its user config (~/.claude.json).',
  codex:
    'Codex keeps only the URL (~/.codex/config.toml) and reads the token from ' +
    'DBROWSER_MCP_TOKEN, which dbrowser terminals set.'
}

export const TONE_DOTS: Record<AgentToolsTone, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-destructive',
  muted: 'bg-muted-foreground/35'
}

export function serverRowView(status: McpServerStatus | null): AgentToolsRowView {
  if (status === null) return { tone: 'muted', summary: 'Checking…' }
  switch (status.state) {
    case 'running':
      return {
        tone: 'success',
        summary: `Running on port ${status.port ?? '?'}`,
        ...(status.url ? { detail: status.url } : {})
      }
    case 'starting':
      return { tone: 'muted', summary: 'Starting…' }
    case 'failed':
      return {
        tone: 'error',
        summary: 'Failed to start',
        ...(status.error ? { detail: status.error } : {})
      }
    case 'stopped':
      return { tone: 'muted', summary: 'Stopped' }
  }
}

/**
 * One agent's row. Registering needs the running server (its URL and token);
 * removing does not.
 */
export function agentRowView(
  registration: McpAgentRegistration | undefined,
  serverRunning: boolean,
  agent: McpAgentId = registration?.agent ?? 'claude'
): AgentRowView {
  const name = AGENT_NAMES[agent]
  const detail = registration?.detail ? { detail: registration.detail } : {}
  const adding = (actions: McpAgentAction[]): McpAgentAction[] =>
    serverRunning ? actions : actions.filter((action) => action === 'remove')
  if (!registration) return { name, tone: 'muted', summary: 'Checking…', actions: [] }
  switch (registration.state) {
    case 'not-detected':
      return { name, tone: 'muted', summary: 'Not detected', ...detail, actions: [] }
    case 'not-registered':
      return {
        name,
        tone: 'muted',
        summary: 'Not registered',
        ...detail,
        actions: adding(['register'])
      }
    case 'registered':
      return {
        name,
        tone: 'success',
        summary: 'Registered',
        ...detail,
        actions: adding(['reregister', 'remove'])
      }
    case 'stale':
      return {
        name,
        tone: 'warning',
        summary: 'Out of date',
        ...detail,
        actions: adding(['reregister', 'remove'])
      }
    case 'error':
      return { name, tone: 'error', summary: 'Could not check', ...detail, actions: ['remove'] }
  }
}
