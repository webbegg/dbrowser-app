// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The first list's loading state: bars in the geometry of the rows they stand
 * for, pulsing on one composited layer (`animate-skeleton` once on the
 * container, so any number of bars costs one opacity animation).
 */
import { cn } from '../../lib/utils'

function GhostBar({ className }: { className?: string | undefined }) {
  return <span aria-hidden className={cn('block h-3 rounded bg-muted-foreground/15', className)} />
}

/** Widths cycle rather than randomize, so the ghost renders the same on every pass. */
const TITLE_WIDTHS = ['w-3/5', 'w-2/5', 'w-1/2', 'w-2/3', 'w-2/5', 'w-3/5', 'w-1/2']
const META_WIDTHS = ['w-2/5', 'w-1/3', 'w-2/5', 'w-1/4', 'w-1/3', 'w-2/5', 'w-1/3']

/** Rows in the list's own grid — glyph, title over meta, time over diffstat. */
export function PullRequestListGhost({
  rows = 7,
  caption
}: {
  rows?: number
  /** Said where the group headers speak, for the states with something to say — a search. */
  caption?: string
}) {
  return (
    <div
      role="status"
      aria-label={caption ?? 'Loading pull requests'}
      className="motion-safe:animate-skeleton space-y-0.5"
    >
      {caption ? (
        <p className="px-3 pb-1 text-xs font-medium text-muted-foreground/70">{caption}</p>
      ) : null}
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-md px-3 py-2.5"
        >
          <GhostBar className="size-4 rounded-full" />
          <div className="min-w-0 space-y-1.5">
            <GhostBar className={cn('h-4', TITLE_WIDTHS[index % TITLE_WIDTHS.length])} />
            <GhostBar className={cn('h-3.5', META_WIDTHS[index % META_WIDTHS.length])} />
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <GhostBar className="w-12" />
            <GhostBar className="w-16" />
          </div>
        </div>
      ))}
    </div>
  )
}
