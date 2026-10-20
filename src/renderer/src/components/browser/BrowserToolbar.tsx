// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The project browser's toolbar: back, forward, reload, the URL bar, and the
 * dev server control at its trailing end, with a loading bar along its
 * bottom edge. The URL bar shows the page's URL until focused; Enter opens
 * what was typed (see `resolveAddressBarInput`), Escape restores it.
 *
 * Upstream: `PreviewChromeRow` of t3code
 * (`apps/web/src/components/preview/PreviewChromeRow.tsx`), without capture,
 * annotation or picture-in-picture.
 */
import { ArrowLeftIcon, ArrowRightIcon } from 'lucide-react'
import { useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'

import { Button } from '@renderer/components/ui/button'
import { InputGroup, InputGroupInput } from '@renderer/components/ui/input-group'
import { RefreshIcon } from '@renderer/components/ui/refresh-icon'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { resolveAddressBarInput } from '@renderer/browser/addressBar.logic'

function ToolbarButton({
  label,
  disabled,
  onClick,
  children
}: {
  label: string
  disabled: boolean
  onClick: () => void
  children: ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  )
}

export function BrowserToolbar({
  url,
  loading,
  canGoBack,
  canGoForward,
  canReload,
  inputDisabled,
  onBack,
  onForward,
  onReload,
  onOpen,
  onInvalidInput,
  trailing
}: {
  /** The URL bar's text when not editing. */
  url: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  canReload: boolean
  inputDisabled: boolean
  onBack: () => void
  onForward: () => void
  onReload: () => void
  /** Receives an absolute http(s) URL. */
  onOpen: (url: string) => void
  /** What was typed cannot be opened (another scheme). */
  onInvalidInput: () => void
  trailing: ReactNode
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [draft, setDraft] = useState(url)
  const [editing, setEditing] = useState(false)

  const submit = (event: FormEvent | KeyboardEvent): void => {
    event.preventDefault()
    if (draft.trim().length === 0) return
    const next = resolveAddressBarInput(draft)
    if (next === null) {
      onInvalidInput()
      return
    }
    onOpen(next)
    inputRef.current?.blur()
  }

  return (
    <div className="relative shrink-0">
      <form
        onSubmit={submit}
        className="flex h-10 items-center gap-1 border-border/60 border-b bg-background px-2"
      >
        <div className="flex items-center gap-0.5" role="group" aria-label="Navigation">
          <ToolbarButton label="Back" disabled={!canGoBack} onClick={onBack}>
            <ArrowLeftIcon />
          </ToolbarButton>
          <ToolbarButton label="Forward" disabled={!canGoForward} onClick={onForward}>
            <ArrowRightIcon />
          </ToolbarButton>
          <ToolbarButton label="Reload" disabled={!canReload} onClick={onReload}>
            <RefreshIcon refreshing={loading} />
          </ToolbarButton>
        </div>
        <InputGroup variant="ghost" className="h-7 min-w-0 flex-1">
          <InputGroupInput
            ref={inputRef}
            aria-label="Address"
            value={editing ? draft : url}
            onChange={(event) => setDraft(event.target.value)}
            onFocus={() => {
              setDraft(url)
              setEditing(true)
              queueMicrotask(() => inputRef.current?.select())
            }}
            onBlur={() => setEditing(false)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submit(event)
              if (event.key === 'Escape') {
                event.preventDefault()
                setDraft(url)
                inputRef.current?.blur()
              }
            }}
            placeholder="Search or enter URL"
            spellCheck={false}
            disabled={inputDisabled}
            size="sm"
          />
        </InputGroup>
        {trailing}
      </form>
      <div
        aria-hidden
        data-loading={loading}
        className="preview-loading-progress pointer-events-none absolute bottom-0 left-0 z-10 h-0.5 w-full origin-left rounded-r-full bg-primary"
        style={{ boxShadow: '0 0 6px 1px var(--color-ring)' }}
      />
    </div>
  )
}
