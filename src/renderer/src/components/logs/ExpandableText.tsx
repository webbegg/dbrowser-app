/**
 * A log row's message: two lines at most until the user expands it, with a
 * toggle only when the message is longer than that (several lines, or a
 * long single line).
 */
import { useState, type ComponentProps } from 'react'

import { cn } from '@renderer/lib/utils'

/** A single line longer than this likely wraps past two lines in the panel. */
const LONG_LINE_LENGTH = 160

function isLong(text: string): boolean {
  return text.includes('\n') || text.length > LONG_LINE_LENGTH
}

export function ExpandableText({
  text,
  className,
  ...props
}: { text: string } & Omit<ComponentProps<'p'>, 'children'>): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const long = isLong(text)
  return (
    <div className="min-w-0">
      <p
        {...props}
        className={cn('whitespace-pre-wrap break-words', !expanded && 'line-clamp-2', className)}
        data-expanded={expanded}
      >
        {text}
      </p>
      {long && (
        <button
          type="button"
          className="cursor-pointer text-muted-foreground text-xs hover:text-foreground"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}
