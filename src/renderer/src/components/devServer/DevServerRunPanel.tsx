/**
 * The right panel's Run tab: the dev server's output once it ran, or, while
 * it never ran in this session, a "Start Dev" empty state that starts it
 * through the shared run flow (`run`, from `useDevServerRun`, so an
 * untrusted project still asks for trust first).
 */
import { PlayIcon } from 'lucide-react'

import { Button } from '@renderer/components/ui/button'
import { useDevServerStore } from '@renderer/devServerStore'
import {
  devServerControl,
  devServerHasOutput,
  EMPTY_DEV_SERVER
} from '@renderer/devServerStore.logic'
import { DevServerOutputPanel } from './DevServerOutputPanel'

export function DevServerRunPanel({
  projectId,
  run
}: {
  projectId: string
  run: () => void
}): React.JSX.Element {
  const entry = useDevServerStore((state) => state.projects[projectId]) ?? EMPTY_DEV_SERVER
  if (devServerHasOutput(entry.state)) return <DevServerOutputPanel projectId={projectId} />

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
