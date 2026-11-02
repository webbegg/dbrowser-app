/**
 * The bottom panel's play button: it runs the dev server while it is
 * stopped and stops it while it runs; its dropdown starts, stops and
 * restarts it. Starting goes through the shared run flow (`run`, from
 * `useDevServerRun`), and every failure becomes a toast.
 */
import { ChevronDownIcon, PlayIcon, RotateCcwIcon, SquareIcon } from 'lucide-react'

import { Button } from '@renderer/components/ui/button'
import { Menu, MenuItem, MenuPopup, MenuTrigger } from '@renderer/components/ui/menu'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { useDevServerStore } from '@renderer/devServerStore'
import { devServerControl, EMPTY_DEV_SERVER } from '@renderer/devServerStore.logic'
import { reportDevServerFailure } from './useDevServerRun'

export function DevServerRunButton({
  projectId,
  run
}: {
  projectId: string
  run: () => void
}): React.JSX.Element {
  const entry = useDevServerStore((state) => state.projects[projectId]) ?? EMPTY_DEV_SERVER
  const stopDevServer = useDevServerStore((state) => state.stopDevServer)
  const restartDevServer = useDevServerStore((state) => state.restartDevServer)
  const control = devServerControl(entry)
  const running = control.action === 'stop'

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

  const label = running ? 'Stop the dev server' : 'Start the dev server'
  return (
    <div role="group" aria-label="Dev server" className="flex shrink-0 items-center">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={label}
              disabled={control.disabled}
              onClick={running ? stop : run}
              className="rounded-e-none"
            />
          }
        >
          {running ? <SquareIcon /> : <PlayIcon />}
        </TooltipTrigger>
        <TooltipPopup>{running ? 'Stop' : 'Run'}</TooltipPopup>
      </Tooltip>
      <Menu>
        <MenuTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label="Dev server actions"
              className="w-4 rounded-s-none sm:w-4"
            />
          }
        >
          <ChevronDownIcon className="size-3" />
        </MenuTrigger>
        <MenuPopup align="end" side="bottom">
          <MenuItem disabled={running || control.disabled} onClick={run}>
            <PlayIcon />
            Start
          </MenuItem>
          <MenuItem disabled={!running || control.disabled} onClick={stop}>
            <SquareIcon />
            Stop
          </MenuItem>
          <MenuItem
            disabled={entry.state.status !== 'running' || control.disabled}
            onClick={restart}
          >
            <RotateCcwIcon />
            Restart
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  )
}
