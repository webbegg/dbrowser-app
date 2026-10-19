/**
 * The project page's dev server control: its state, the local URL once it
 * answers, Run / Stop, and a button that shows its output in the terminal
 * drawer. Running an untrusted project first asks for trust. The URL opens
 * in the system browser for now (the window open handler sends it there);
 * the embedded browser comes later.
 */
import {
  ExternalLinkIcon,
  PlayIcon,
  RotateCcwIcon,
  SquareIcon,
  SquareTerminalIcon
} from 'lucide-react'
import { useState } from 'react'

import { Button } from '@renderer/components/ui/button'
import { Spinner } from '@renderer/components/ui/spinner'
import { toastManager } from '@renderer/components/ui/toast'
import { useDevServerStore } from '@renderer/devServerStore'
import {
  devServerControl,
  devServerHasOutput,
  devServerStatusLabel,
  EMPTY_DEV_SERVER
} from '@renderer/devServerStore.logic'
import { cn } from '@renderer/lib/utils'
import { useTerminalStore } from '@renderer/terminalStore'
import { DevServerTrustDialog } from './DevServerTrustDialog'

function StatusDot({ status }: { status: string }): React.JSX.Element {
  return (
    <span
      aria-hidden
      className={cn(
        'size-2 shrink-0 rounded-full',
        (status === 'installing' || status === 'starting') && 'animate-pulse bg-warning',
        status === 'running' && 'bg-success',
        status === 'error' && 'bg-destructive',
        (status === 'idle' || status === 'stopped') && 'bg-muted-foreground'
      )}
    />
  )
}

function reportFailure(title: string, cause: unknown): void {
  toastManager.add({
    type: 'error',
    title,
    description: cause instanceof Error ? cause.message : 'An error occurred.'
  })
}

export function DevServerControl({
  projectId,
  projectTitle
}: {
  projectId: string
  projectTitle: string
}): React.JSX.Element {
  const entry = useDevServerStore((state) => state.projects[projectId]) ?? EMPTY_DEV_SERVER
  const startDevServer = useDevServerStore((state) => state.startDevServer)
  const trustAndStartDevServer = useDevServerStore((state) => state.trustAndStartDevServer)
  const stopDevServer = useDevServerStore((state) => state.stopDevServer)
  const loadDevServer = useDevServerStore((state) => state.loadDevServer)
  const showDevServerOutput = useTerminalStore((state) => state.showDevServerOutput)
  const [confirmingTrust, setConfirmingTrust] = useState(false)
  const { state, info, loadError } = entry
  const control = devServerControl(entry)
  const busy = state.status === 'installing' || state.status === 'starting'

  const run = (): void => {
    void startDevServer(projectId)
      .then((result) => {
        if (result === 'needs-trust') setConfirmingTrust(true)
        else showDevServerOutput(projectId)
      })
      .catch((cause: unknown) => reportFailure('Could not start the dev server', cause))
  }

  const trustAndRun = (): void => {
    setConfirmingTrust(false)
    void trustAndStartDevServer(projectId)
      .then(() => showDevServerOutput(projectId))
      .catch((cause: unknown) => reportFailure('Could not start the dev server', cause))
  }

  const stop = (): void => {
    void stopDevServer(projectId).catch((cause: unknown) =>
      reportFailure('Could not stop the dev server', cause)
    )
  }

  return (
    <section
      aria-label="Dev server"
      className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center gap-2">
            <StatusDot status={state.status} />
            <h3 className="font-medium text-foreground text-sm">Dev server</h3>
            <span role="status" className="text-muted-foreground text-xs">
              {devServerStatusLabel(state)}
            </span>
            {busy ? <Spinner size="sm" /> : null}
          </div>
          {state.status === 'running' ? (
            <a
              href={state.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-fit items-center gap-1 font-mono text-foreground text-xs underline-offset-4 hover:underline"
            >
              {state.url}
              <ExternalLinkIcon className="size-3" />
            </a>
          ) : state.status === 'error' ? (
            <p className="text-destructive-foreground text-xs">{state.message}</p>
          ) : loadError !== null ? (
            <p className="text-destructive-foreground text-xs">
              {`Could not read the project: ${loadError}`}
            </p>
          ) : info?.problem ? (
            <p className="text-muted-foreground text-xs">{info.problem.message}</p>
          ) : info?.plan ? (
            <p className="font-mono text-muted-foreground text-xs">{info.plan.devCommand}</p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {devServerHasOutput(state) ? (
            <Button size="sm" variant="ghost" onClick={() => showDevServerOutput(projectId)}>
              <SquareTerminalIcon className="size-3.5" />
              Output
            </Button>
          ) : null}
          {loadError !== null ? (
            <Button size="sm" variant="outline" onClick={() => void loadDevServer(projectId)}>
              <RotateCcwIcon className="size-3.5" />
              Retry
            </Button>
          ) : null}
          {control.action === 'stop' ? (
            <Button size="sm" variant="outline" disabled={control.disabled} onClick={stop}>
              <SquareIcon className="size-3.5" />
              Stop
            </Button>
          ) : (
            <Button size="sm" disabled={control.disabled} onClick={run}>
              <PlayIcon className="size-3.5" />
              Run dev server
            </Button>
          )}
        </div>
      </div>
      <DevServerTrustDialog
        open={confirmingTrust}
        onOpenChange={setConfirmingTrust}
        projectTitle={projectTitle}
        plan={info?.plan ?? null}
        onTrust={trustAndRun}
      />
    </section>
  )
}
