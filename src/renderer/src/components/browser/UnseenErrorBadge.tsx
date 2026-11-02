/**
 * The browser toolbar's unseen-error badge: how many console errors and
 * failed requests the project's embedded browser had since the user last
 * looked at the Console and Network tabs (warnings are not counted). It
 * reads the project's logs itself, so it counts while the panel is closed.
 * Clicking it opens the right panel's bottom panel on the tab with the newest of those
 * errors: a console error dates from when it was logged, a failed request
 * from when it failed.
 */
import { useEffect, useMemo } from 'react'

import type { PreviewConsoleEntry } from '@shared/contracts/previewConsole'
import { isFailedNetworkEntry, type PreviewNetworkEntry } from '@shared/contracts/previewNetwork'
import { Badge } from '@renderer/components/ui/badge'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { useConsoleLogStore } from '@renderer/consoleLogStore'
import { EMPTY_PROJECT_LOG, unseenLogEntries } from '@renderer/logStore.logic'
import { useNetworkLogStore } from '@renderer/networkLogStore'
import { useRightPanelStore, type RightPanelBottomTab } from '@renderer/rightPanelStore'

function isConsoleError(entry: PreviewConsoleEntry): boolean {
  return entry.level === 'error'
}

/** When the newest of `times` happened; `-Infinity` without any. */
function newest(times: readonly number[]): number {
  return Math.max(-Infinity, ...times)
}

/** The unseen errors of a project's two logs, and the tab holding the newest one. */
function unseenErrors(
  consoleErrors: readonly PreviewConsoleEntry[],
  failedRequests: readonly PreviewNetworkEntry[]
): { count: number; newestKind: RightPanelBottomTab } {
  const newestConsole = newest(consoleErrors.map((entry) => entry.timestamp))
  const newestNetwork = newest(failedRequests.map((entry) => entry.endTime ?? entry.startTime))
  return {
    count: consoleErrors.length + failedRequests.length,
    newestKind: newestNetwork > newestConsole ? 'network' : 'console'
  }
}

export function UnseenErrorBadge({ projectId }: { projectId: string }): React.JSX.Element | null {
  const consoleLog = useConsoleLogStore((state) => state.projects[projectId]) ?? EMPTY_PROJECT_LOG
  const networkLog = useNetworkLogStore((state) => state.projects[projectId]) ?? EMPTY_PROJECT_LOG
  const loadConsole = useConsoleLogStore((state) => state.load)
  const loadNetwork = useNetworkLogStore((state) => state.load)
  const openPanel = useRightPanelStore((state) => state.openBottomTab)

  useEffect(() => {
    void loadConsole(projectId)
    void loadNetwork(projectId)
  }, [loadConsole, loadNetwork, projectId])

  const { count, newestKind } = useMemo(
    () =>
      unseenErrors(
        unseenLogEntries(consoleLog, isConsoleError),
        unseenLogEntries(networkLog, isFailedNetworkEntry)
      ),
    [consoleLog, networkLog]
  )

  if (count === 0) return null
  const label = count === 1 ? '1 new error' : `${count} new errors`
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge
            render={<button type="button" onClick={() => openPanel(projectId, newestKind)} />}
            variant="destructive"
            className="[-webkit-app-region:no-drag]"
            aria-label={label}
            data-unseen-error-badge=""
          />
        }
      >
        {count}
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  )
}
