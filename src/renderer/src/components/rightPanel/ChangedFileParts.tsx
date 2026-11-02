/**
 * The pieces a changed file is shown with, in the Changes list and above an
 * opened file's diff: its directory dimmed and truncated in the middle with
 * the file name emphasized, and its small square status badge. In a narrow
 * panel the directory gives way first; a name still too long is truncated at
 * its end.
 */
import type { LocalChangedFile } from '@shared/contracts/localChanges'
import { MiddleTruncate } from '@renderer/components/ui/middle-truncate'
import { cn } from '@renderer/lib/utils'
import { CHANGE_STATUS_BADGE, splitChangedPath } from './changesTab.logic'

export function ChangedFilePath({ path }: { path: string }): React.JSX.Element {
  const { directory, name } = splitChangedPath(path)
  return (
    <span className="flex min-w-0 flex-1 items-baseline">
      {directory ? (
        <MiddleTruncate
          value={directory}
          className="shrink text-muted-foreground"
          data-change-directory=""
        />
      ) : null}
      <span
        className="min-w-0 shrink-[0.001] truncate font-medium text-foreground"
        data-change-name=""
      >
        {name}
      </span>
    </span>
  )
}

export function ChangeStatusBadge({
  status
}: {
  status: LocalChangedFile['status']
}): React.JSX.Element {
  const badge = CHANGE_STATUS_BADGE[status]
  return (
    <span
      role="img"
      aria-label={badge.label}
      className={cn(
        'inline-flex size-4 shrink-0 items-center justify-center rounded-[3px] font-mono font-semibold text-[10px] leading-none',
        badge.className
      )}
      data-change-badge=""
    >
      {badge.letter}
    </span>
  )
}
