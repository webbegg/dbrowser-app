/**
 * Asks before a switch stops busy work in the active workspace (a dev
 * server, a terminal running a command, an agent driving the browser),
 * listing everything that stops. Shown only when the switch preview says
 * so; "Stay here" leaves everything as it was. Mounted once in the shell; it
 * also reports what a switch could not stop.
 */
import { useEffect } from 'react'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle
} from '@renderer/components/ui/alert-dialog'
import { Button } from '@renderer/components/ui/button'
import { toastManager } from '@renderer/components/ui/toast'
import { useProjectsStore } from '@renderer/projectsStore'
import { describeFailures, describeSwitchStops } from './switchWorkspace.logic'

function useProjectTitle(projectId: string | null | undefined): string | null {
  return useProjectsStore((state) =>
    projectId ? (state.projects?.find((project) => project.id === projectId)?.title ?? null) : null
  )
}

export function SwitchWorkspaceDialog(): React.JSX.Element {
  const pending = useActiveWorkspaceStore((state) => state.pending)
  const confirmSwitch = useActiveWorkspaceStore((state) => state.confirmSwitch)
  const cancelSwitch = useActiveWorkspaceStore((state) => state.cancelSwitch)
  const failures = useActiveWorkspaceStore((state) => state.failures)
  const dismissFailures = useActiveWorkspaceStore((state) => state.dismissFailures)
  const fromTitle = useProjectTitle(pending?.from) ?? 'the current workspace'
  const toTitle = useProjectTitle(pending?.to)
  const failedTitle = useProjectTitle(failures?.projectId) ?? 'the previous workspace'

  useEffect(() => {
    if (!failures) return
    toastManager.add({
      type: 'warning',
      title: `Some of ${failedTitle} did not stop`,
      description: `Could not stop ${describeFailures(failures.failures)}.`
    })
    dismissFailures()
  }, [dismissFailures, failedTitle, failures])

  return (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && cancelSwitch()}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {toTitle ? `Switch to ${toTitle}?` : 'Close the workspace?'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {`Only one workspace runs at a time. Switching stops everything in ${fromTitle}:`}
          </AlertDialogDescription>
          <ul className="mt-2 list-disc pl-5 text-sm">
            {describeSwitchStops(pending?.closes ?? []).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>Stay here</AlertDialogClose>
          <Button variant="destructive" onClick={confirmSwitch}>
            Stop and switch
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  )
}
