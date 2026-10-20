/**
 * The dev server control in the browser controls (the project titlebar): a
 * status dot and label (the error or the command in its tooltip), the
 * output, restart and Run / Stop buttons. Narrow windows keep the dot and
 * the icons; the status label and the Run / Stop words hide. Running an untrusted project first asks for trust. The
 * browser loads the dev server's URL on its own once it runs.
 */
import { PlayIcon, RotateCcwIcon, SquareIcon, SquareTerminalIcon } from 'lucide-react'

import { Button } from '@renderer/components/ui/button'
import { Spinner } from '@renderer/components/ui/spinner'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { useDevServerStore } from '@renderer/devServerStore'
import {
  devServerControl,
  devServerHasOutput,
  devServerStatusLabel,
  EMPTY_DEV_SERVER,
  type DevServerEntry
} from '@renderer/devServerStore.logic'
import { cn } from '@renderer/lib/utils'
import { useTerminalStore } from '@renderer/terminalStore'
import { reportDevServerFailure, useDevServerRun } from './useDevServerRun'

export function DevServerStatusDot({ status }: { status: string }): React.JSX.Element {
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

/** The status tooltip: why it failed, what it runs, or where it answers. */
function statusDetail(entry: DevServerEntry): string | null {
  const { state, info, loadError } = entry
  if (state.status === 'running') return state.url
  if (state.status === 'error') return state.message
  if (loadError !== null) return `Could not read the project: ${loadError}`
  if (info?.problem) return info.problem.message
  return info?.plan?.devCommand ?? null
}

export function DevServerControl({
  projectId,
  projectTitle
}: {
  projectId: string
  projectTitle: string
}): React.JSX.Element {
  const entry = useDevServerStore((state) => state.projects[projectId]) ?? EMPTY_DEV_SERVER
  const stopDevServer = useDevServerStore((state) => state.stopDevServer)
  const restartDevServer = useDevServerStore((state) => state.restartDevServer)
  const loadDevServer = useDevServerStore((state) => state.loadDevServer)
  const showDevServerOutput = useTerminalStore((state) => state.showDevServerOutput)
  const { run, dialog } = useDevServerRun(projectId, projectTitle)
  const { state, loadError } = entry
  const control = devServerControl(entry)
  const busy = state.status === 'installing' || state.status === 'starting'
  const detail = statusDetail(entry)

  const stop = (): void => {
    void stopDevServer(projectId).catch((cause: unknown) =>
      reportDevServerFailure('Could not stop the dev server', cause)
    )
  }

  const restart = (): void => {
    void restartDevServer(projectId).catch((cause: unknown) =>
      reportDevServerFailure('Could not restart the dev server', cause)
    )
  }

  const status = (
    <span className="flex items-center gap-1.5 px-1 text-muted-foreground text-xs">
      <DevServerStatusDot status={state.status} />
      <span role="status" className="whitespace-nowrap max-lg:sr-only">
        {devServerStatusLabel(state)}
      </span>
      {busy ? <Spinner size="sm" /> : null}
    </span>
  )

  return (
    <div role="group" aria-label="Dev server" className="flex shrink-0 items-center gap-0.5">
      {detail === null ? (
        status
      ) : (
        <Tooltip>
          <TooltipTrigger
            // A drag region swallows hover, so the tooltip's trigger opts out.
            render={<span className="cursor-default [-webkit-app-region:no-drag]" />}
          >
            {status}
          </TooltipTrigger>
          <TooltipPopup className="max-w-sm break-all font-mono text-xs">{detail}</TooltipPopup>
        </Tooltip>
      )}
      {devServerHasOutput(state) ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="Show dev server output"
                onClick={() => showDevServerOutput(projectId)}
              />
            }
          >
            <SquareTerminalIcon />
          </TooltipTrigger>
          <TooltipPopup>Output</TooltipPopup>
        </Tooltip>
      ) : null}
      {loadError !== null ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => void loadDevServer(projectId)}
        >
          <RotateCcwIcon />
          Retry
        </Button>
      ) : null}
      {state.status === 'running' ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="Restart the dev server"
                disabled={control.disabled}
                onClick={restart}
              />
            }
          >
            <RotateCcwIcon />
          </TooltipTrigger>
          <TooltipPopup>Restart</TooltipPopup>
        </Tooltip>
      ) : null}
      {control.action === 'stop' ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={control.disabled}
          onClick={stop}
        >
          <SquareIcon />
          <span className="max-md:sr-only">Stop</span>
        </Button>
      ) : (
        <Button type="button" size="xs" disabled={control.disabled} onClick={run}>
          <PlayIcon />
          <span className="max-md:sr-only">Run</span>
        </Button>
      )}
      {dialog}
    </div>
  )
}
