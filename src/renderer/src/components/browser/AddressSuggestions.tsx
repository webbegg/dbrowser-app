/**
 * The URL bar's suggestions: the local servers listening on the machine, in
 * a listbox under the URL bar while it is focused. The URL bar keeps the
 * keyboard (combobox pattern: the arrow keys move `activeIndex`, Enter opens
 * it); the options take mouse clicks without stealing focus.
 *
 * It is portaled to the body: the project's `<webview>` sits above the page
 * (z-30), so a list inside the titlebar would be hidden behind the guest.
 * t3code's URL bar has no suggestions.
 */
import { GlobeIcon } from 'lucide-react'
import { useLayoutEffect, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'

import type { DiscoveredLocalServer } from '@shared/contracts/localServers'
import { cn } from '@renderer/lib/utils'
import { describeLocalServer, suggestionOptionId } from '@renderer/localServersStore.logic'

export function AddressSuggestions({
  id,
  anchor,
  servers,
  activeIndex,
  onHighlight,
  onPick
}: {
  id: string
  /** The element the list hangs under and matches in width. */
  anchor: RefObject<HTMLElement | null>
  servers: readonly DiscoveredLocalServer[]
  activeIndex: number
  onHighlight: (index: number) => void
  onPick: (server: DiscoveredLocalServer) => void
}): React.JSX.Element | null {
  const [rect, setRect] = useState<{ top: number; left: number; width: number } | null>(null)

  useLayoutEffect(() => {
    const element = anchor.current
    if (!element) return
    const measure = (): void => {
      const box = element.getBoundingClientRect()
      setRect({ top: box.bottom + 4, left: box.left, width: box.width })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [anchor])

  if (rect === null) return null
  return createPortal(
    <div
      id={id}
      role="listbox"
      aria-label="Local servers"
      className="dropdown-glass fixed z-[130] max-h-80 min-w-64 overflow-y-auto rounded-lg p-1 shadow-[0_16px_40px_-18px_rgb(0_0_0/55%)] [-webkit-app-region:no-drag] dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)]"
      style={{ top: rect.top, left: rect.left, width: rect.width }}
    >
      <div aria-hidden className="px-2 pt-1 pb-1.5 text-muted-foreground text-xs">
        Local servers
      </div>
      {servers.map((server, index) => {
        const { title } = describeLocalServer(server)
        const active = index === activeIndex
        return (
          <div
            key={`${server.host}:${server.port}`}
            id={suggestionOptionId(id, index)}
            role="option"
            aria-selected={active}
            // Keeps the URL bar focused, so the click lands before it blurs.
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => {
              if (!active) onHighlight(index)
            }}
            onClick={() => onPick(server)}
            className={cn(
              'flex min-h-7 cursor-default select-none items-center gap-2 rounded-sm px-2 py-1 text-foreground text-sm',
              active && 'bg-accent text-accent-foreground'
            )}
          >
            <GlobeIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium">{title}</span>
            <span className="ml-auto truncate pl-2 font-mono text-muted-foreground text-xs">
              {server.url}
            </span>
          </div>
        )
      })}
    </div>,
    document.body
  )
}
