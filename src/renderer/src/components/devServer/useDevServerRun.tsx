/**
 * Starts a project's dev server the way every control does: an untrusted
 * project first asks for trust (the returned `dialog` must be rendered), and
 * a started run shows its output in the terminal drawer. Failures become
 * toasts.
 */
import { useState, type ReactNode } from 'react'

import { toastManager } from '@renderer/components/ui/toast'
import { useDevServerStore } from '@renderer/devServerStore'
import { EMPTY_DEV_SERVER } from '@renderer/devServerStore.logic'
import { useTerminalStore } from '@renderer/terminalStore'
import { DevServerTrustDialog } from './DevServerTrustDialog'

export function reportDevServerFailure(title: string, cause: unknown): void {
  toastManager.add({
    type: 'error',
    title,
    description: cause instanceof Error ? cause.message : 'An error occurred.'
  })
}

export function useDevServerRun(
  projectId: string,
  projectTitle: string
): { readonly run: () => void; readonly dialog: ReactNode } {
  const plan = useDevServerStore((state) => state.projects[projectId] ?? EMPTY_DEV_SERVER).info
    ?.plan
  const startDevServer = useDevServerStore((state) => state.startDevServer)
  const trustAndStartDevServer = useDevServerStore((state) => state.trustAndStartDevServer)
  const showDevServerOutput = useTerminalStore((state) => state.showDevServerOutput)
  const [confirmingTrust, setConfirmingTrust] = useState(false)

  const run = (): void => {
    void startDevServer(projectId)
      .then((result) => {
        if (result === 'needs-trust') setConfirmingTrust(true)
        else showDevServerOutput(projectId)
      })
      .catch((cause: unknown) => reportDevServerFailure('Could not start the dev server', cause))
  }

  const trustAndRun = (): void => {
    setConfirmingTrust(false)
    void trustAndStartDevServer(projectId)
      .then(() => showDevServerOutput(projectId))
      .catch((cause: unknown) => reportDevServerFailure('Could not start the dev server', cause))
  }

  const dialog = (
    <DevServerTrustDialog
      open={confirmingTrust}
      onOpenChange={setConfirmingTrust}
      projectTitle={projectTitle}
      plan={plan ?? null}
      onTrust={trustAndRun}
    />
  )
  return { run, dialog }
}
