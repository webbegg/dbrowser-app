/**
 * The status bar at the top of the right panel's Run tab: a status dot and
 * label (the error, the command or the URL in its tooltip), a Retry when the
 * project could not be read, and Restart and Stop while the dev server runs.
 * Starting lives on the Run tab's "Start Dev" empty state and the bottom
 * panel's play button.
 */
import { RotateCcwIcon, SquareIcon } from 'lucide-react'

import { Button } from '@renderer/components/ui/button'
import { Spinner } from '@renderer/components/ui/spinner'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { useDevServerStore } from '@renderer/devServerStore'
import {
  devServerControl,
  devServerStatusLabel,
  EMPTY_DEV_SERVER,
  type DevServerEntry
} from '@renderer/devServerStore.logic'
import { cn } from '@renderer/lib/utils'
import { reportDevServerFailure } from './useDevServerRun'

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

export function DevServerStatusBar({ projectId }: { projectId: string }): React.JSX.Element {
  const entry = useDevServerStore((state) => state.projects[projectId]) ?? EMPTY_DEV_SERVER
  const stopDevServer = useDevServerStore((state) => state.stopDevServer)
  const restartDevServer = useDevServerStore((state) => state.restartDevServer)
  const loadDevServer = useDevServerStore((state) => state.loadDevServer)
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
    <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
      <DevServerStatusDot status={state.status} />
      <span role="status" className="truncate">
        {devServerStatusLabel(state)}
      </span>
      {busy ? <Spinner size="sm" /> : null}
    </span>
  )

  return (
    <div
      role="group"
      aria-label="Dev server"
      className="flex h-8 shrink-0 items-center gap-1 border-border border-b px-3"
    >
      <div className="flex min-w-0 flex-1 items-center">
        {detail === null ? (
          status
        ) : (
          <Tooltip>
            <TooltipTrigger render={<span className="flex min-w-0 cursor-default" />}>
              {status}
            </TooltipTrigger>
            <TooltipPopup className="max-w-sm break-all font-mono text-xs">{detail}</TooltipPopup>
          </Tooltip>
        )}
      </div>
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
          Stop
        </Button>
      ) : null}
    </div>
  )
}
