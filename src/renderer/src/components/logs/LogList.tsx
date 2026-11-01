/**
 * A log tab's scrolling list (the Console, and the Network tab): the rows,
 * oldest first, a notice of how many older entries were dropped, and the
 * tab's empty state when there is nothing to show. It sticks to the bottom
 * while the user is there, so new entries stay in view, and stays put once
 * the user scrolls up to read.
 */
import { useLayoutEffect, useRef, type ReactNode } from 'react'

/** How close to the bottom still counts as "at the bottom", in pixels. */
const STICK_THRESHOLD_PX = 24

function droppedLabel(dropped: number): string {
  return dropped === 1 ? '1 older entry was dropped' : `${dropped} older entries were dropped`
}

export function LogList<T>({
  items,
  itemKey,
  renderItem,
  dropped,
  empty
}: {
  items: readonly T[]
  itemKey: (item: T) => string | number
  renderItem: (item: T) => ReactNode
  /** Older entries the log no longer holds. */
  dropped: number
  /** What shows when there are no items. */
  empty: ReactNode
}): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const stuck = useRef(true)

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (element && stuck.current) element.scrollTop = element.scrollHeight
  }, [items])

  if (items.length === 0 && dropped === 0) return <>{empty}</>

  return (
    <div
      ref={scrollRef}
      className="min-h-0 flex-1 overflow-y-auto"
      data-log-list
      onScroll={(event) => {
        const element = event.currentTarget
        stuck.current =
          element.scrollHeight - element.scrollTop - element.clientHeight <= STICK_THRESHOLD_PX
      }}
    >
      {dropped > 0 && (
        <p
          className="border-border border-b px-3 py-1 text-muted-foreground text-xs"
          data-log-dropped
        >
          {droppedLabel(dropped)}
        </p>
      )}
      {items.length === 0 ? (
        empty
      ) : (
        <ul className="flex flex-col">
          {items.map((item) => (
            <li key={itemKey(item)} className="border-border border-b last:border-b-0">
              {renderItem(item)}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
