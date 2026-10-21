/**
 * Settings → Agent tools: dbrowser's MCP server (state, URL, a token reset)
 * and, for Claude Code and Codex, whether they have it registered, with
 * Register / Re-register / Remove. Main runs the agents' CLIs and keeps the
 * token; this page sends only an agent and an action and gets statuses
 * back (`getMcpAgentRegistrations`, `applyMcpAgentAction`).
 */
import { useEffect, useState } from 'react'

import { MCP_AGENT_IDS, type McpAgentAction, type McpAgentId } from '@shared/contracts/mcp'
import { agentToolsErrorMessage, useAgentToolsStore } from '@renderer/hooks/useAgentTools'
import { cn } from '@renderer/lib/utils'
import { Button } from '../ui/button'
import { RefreshIcon } from '../ui/refresh-icon'
import { toastManager } from '../ui/toast'
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle
} from '../ui/alert-dialog'
import {
  AGENT_ACTION_LABELS,
  AGENT_NAMES,
  AGENT_TOKEN_NOTES,
  TONE_DOTS,
  agentRowView,
  serverRowView,
  type AgentToolsTone
} from './agentToolsView'
import { SettingsGroup } from './SettingsGroup'

const DONE_MESSAGES: Record<McpAgentAction, string> = {
  register: 'Registered dbrowser in',
  reregister: 'Registered dbrowser again in',
  remove: 'Removed dbrowser from'
}

function StatusDot({ tone }: { readonly tone: AgentToolsTone }): React.JSX.Element {
  return <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', TONE_DOTS[tone])} aria-hidden />
}

export function AgentToolsSettings(): React.JSX.Element {
  const server = useAgentToolsStore((state) => state.server)
  const agents = useAgentToolsStore((state) => state.agents)
  const checking = useAgentToolsStore((state) => state.checking)
  const busy = useAgentToolsStore((state) => state.busy)
  const error = useAgentToolsStore((state) => state.error)
  const refresh = useAgentToolsStore((state) => state.refresh)
  const apply = useAgentToolsStore((state) => state.apply)
  const regenerate = useAgentToolsStore((state) => state.regenerateToken)
  const [confirmingToken, setConfirmingToken] = useState(false)

  useEffect(() => {
    void refresh()
  }, [refresh])

  const run = async (agent: McpAgentId, action: McpAgentAction): Promise<void> => {
    const failed = `Could not ${AGENT_ACTION_LABELS[action].toLowerCase()} in ${AGENT_NAMES[agent]}`
    try {
      const result = await apply(agent, action)
      toastManager.add(
        result.ok
          ? { type: 'success', title: `${DONE_MESSAGES[action]} ${AGENT_NAMES[agent]}` }
          : { type: 'error', title: failed, description: result.error ?? 'An error occurred.' }
      )
    } catch (cause) {
      toastManager.add({
        type: 'error',
        title: failed,
        description: agentToolsErrorMessage(cause)
      })
    }
  }

  const regenerateToken = async (): Promise<void> => {
    try {
      await regenerate()
      toastManager.add({
        type: 'success',
        title: 'New token created',
        description: 'Re-register your agents so they connect with it.'
      })
    } catch (cause) {
      toastManager.add({
        type: 'error',
        title: 'Could not create a new token',
        description: agentToolsErrorMessage(cause)
      })
    }
  }

  const serverView = serverRowView(server)
  const running = server?.state === 'running'

  return (
    <>
      <SettingsGroup>
        <div className="flex items-start gap-3 px-4 py-3" data-slot="settings-row">
          <StatusDot tone={serverView.tone} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium">MCP server</span>
            <span className="text-xs text-muted-foreground">{error ?? serverView.summary}</span>
            {serverView.detail ? (
              <span className="truncate font-mono text-xs text-muted-foreground">
                {serverView.detail}
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" variant="outline" disabled={checking} onClick={() => void refresh()}>
              <RefreshIcon refreshing={checking} />
              Refresh
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!running || busy !== null}
              onClick={() => setConfirmingToken(true)}
            >
              Regenerate token
            </Button>
          </div>
        </div>
        {MCP_AGENT_IDS.map((agent) => {
          const view = agentRowView(
            agents?.find((item) => item.agent === agent),
            running,
            agent
          )
          return (
            <div key={agent} className="flex items-start gap-3 px-4 py-3" data-slot="settings-row">
              <StatusDot tone={view.tone} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium">{view.name}</span>
                <span className="text-xs text-muted-foreground">
                  {view.summary}
                  {view.detail ? ` — ${view.detail}` : ''}
                </span>
                <span className="text-xs text-muted-foreground/80">{AGENT_TOKEN_NOTES[agent]}</span>
              </div>
              <div className="flex shrink-0 gap-2">
                {view.actions.map((action) => (
                  <Button
                    key={action}
                    size="sm"
                    variant={
                      action === 'reregister' && view.tone === 'warning' ? 'default' : 'outline'
                    }
                    disabled={busy !== null}
                    onClick={() => void run(agent, action)}
                  >
                    {AGENT_ACTION_LABELS[action]}
                  </Button>
                ))}
              </div>
            </div>
          )
        })}
      </SettingsGroup>
      <AlertDialog open={confirmingToken} onOpenChange={setConfirmingToken}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Regenerate the MCP token?</AlertDialogTitle>
            <AlertDialogDescription>
              Agents registered with the current token stop connecting. Re-register Claude Code
              afterwards; Codex picks up the new token in newly opened dbrowser terminals.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>Cancel</AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmingToken(false)
                void regenerateToken()
              }}
            >
              Regenerate token
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  )
}
