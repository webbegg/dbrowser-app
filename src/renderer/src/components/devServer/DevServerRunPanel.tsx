/**
 * The right panel's Run tab: the dev server's output while it runs (and
 * after a failed run, so the failure can be read), or, while it is not
 * running (never started, or stopped), a "Start Dev" empty state that starts
 * it through the shared run flow (`run`, from `useDevServerRun`, so an
 * untrusted project still asks for trust first).
 */
import { PlayIcon } from 'lucide-react'

import { Button } from '@renderer/components/ui/button'
import { useDevServerStore } from '@renderer/devServerStore'
import { devServerControl, EMPTY_DEV_SERVER } from '@renderer/devServerStore.logic'
import { DevServerOutputPanel } from './DevServerOutputPanel'

export function DevServerRunPanel({
  projectId,
  run
}: {
  projectId: string
  run: () => void
}): React.JSX.Element {
  const entry = useDevServerStore((state) => state.projects[projectId]) ?? EMPTY_DEV_SERVER
  const { status } = entry.state
  if (status !== 'idle' && status !== 'stopped') {
    return <DevServerOutputPanel projectId={projectId} />
  }

  const control = devServerControl(entry)
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-4 text-center">
      <PlayIcon aria-hidden className="size-10 text-muted-foreground/60" strokeWidth={1.25} />
      <Button type="button" size="xs" variant="outline" disabled={control.disabled} onClick={run}>
        Start Dev
      </Button>
      <p className="text-muted-foreground text-xs">Test your changes here.</p>
    </div>
  )
}
