/** A log row's copy button; it shows a check for a moment once copied. */
import { CheckIcon, CopyIcon } from 'lucide-react'

import { Button } from '@renderer/components/ui/button'
import { useCopyToClipboard } from '@renderer/hooks/useCopyToClipboard'

export function LogCopyButton({
  value,
  label
}: {
  value: string
  /** The accessible name, e.g. "Copy message". */
  label: string
}): React.JSX.Element {
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: 'log entry',
    onError: (error) => console.warn(error.message)
  })
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label={label}
      title={label}
      className="shrink-0"
      onClick={() => copyToClipboard(value, undefined)}
    >
      {isCopied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  )
}
