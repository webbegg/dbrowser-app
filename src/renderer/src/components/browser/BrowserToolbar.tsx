// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The project browser's controls, laid out inside the page titlebar: back,
 * forward, reload, the URL bar (taking the remaining width), the "Pick
 * element" toggle (pressed while the page shows the picker) and, at its
 * trailing end, the unseen-error badge (the dev server's controls live on the
 * right panel's Run tab), with a loading bar along the titlebar's bottom edge (the titlebar is its
 * positioned ancestor). The URL
 * bar shows the page's URL until focused; Enter opens what was typed (see
 * `resolveAddressBarInput`), Escape restores it. While focused it offers the
 * local servers listening on the machine (`suggestions`, filtered by what is
 * typed; see `AddressSuggestions`): the arrow keys highlight one, Enter or a
 * click opens it.
 *
 * The titlebar is a window drag region: buttons and the input are no-drag
 * through the shared `.drag-region` rules, the URL bar's frame explicitly,
 * and the gaps between controls stay draggable.
 *
 * Upstream: `PreviewChromeRow` of t3code
 * (`apps/web/src/components/preview/PreviewChromeRow.tsx`), without capture,
 * annotation or picture-in-picture.
 */
import { ArrowLeftIcon, ArrowRightIcon, SquareMousePointerIcon } from 'lucide-react'
import { useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'

import type { DiscoveredLocalServer } from '@shared/contracts/localServers'
import { Button } from '@renderer/components/ui/button'
import { InputGroup, InputGroupInput } from '@renderer/components/ui/input-group'
import { RefreshIcon } from '@renderer/components/ui/refresh-icon'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { resolveAddressBarInput } from '@renderer/browser/addressBar.logic'
import {
  filterLocalServerSuggestions,
  moveSuggestionIndex,
  suggestionOptionId,
  suggestionQuery
} from '@renderer/localServersStore.logic'
import { AddressSuggestions } from './AddressSuggestions'

const NO_SUGGESTIONS: readonly DiscoveredLocalServer[] = []

function ToolbarButton({
  label,
  disabled,
  pressed,
  onClick,
  children
}: {
  label: string
  disabled: boolean
  /** A toggle's state; leave undefined for a plain button. */
  pressed?: boolean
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
            aria-pressed={pressed}
            data-pressed={pressed ? '' : undefined}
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
  suggestions = NO_SUGGESTIONS,
  onEditingChange,
  pick,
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
  /** Local servers the URL bar offers while focused. */
  suggestions?: readonly DiscoveredLocalServer[]
  /** The URL bar gained (`true`) or lost focus; its owner looks for suggestions meanwhile. */
  onEditingChange?: (editing: boolean) => void
  /** The "Pick element" toggle; omitted, no toggle is shown. */
  pick?: { pressed: boolean; disabled: boolean; onToggle: () => void }
  trailing: ReactNode
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const groupRef = useRef<HTMLDivElement | null>(null)
  const listboxId = useId()
  const [draft, setDraft] = useState(url)
  const [editing, setEditing] = useState(false)
  /** The highlighted suggestion; -1 is the typed text. */
  const [activeIndex, setActiveIndex] = useState(-1)

  const shown = editing
    ? filterLocalServerSuggestions(suggestions, suggestionQuery(draft, url))
    : NO_SUGGESTIONS
  const open = shown.length > 0
  const active = activeIndex < shown.length ? activeIndex : -1

  const changeEditing = (next: boolean): void => {
    setEditing(next)
    setActiveIndex(-1)
    onEditingChange?.(next)
  }

  const openSuggestion = (server: DiscoveredLocalServer): void => {
    onOpen(server.url)
    inputRef.current?.blur()
  }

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
    <>
      <form onSubmit={submit} className="flex h-full min-w-0 flex-1 items-center gap-1.5">
        <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="Navigation">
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
        <InputGroup
          ref={groupRef}
          variant="ghost"
          className="h-7 min-w-16 flex-1 bg-muted/40 [-webkit-app-region:no-drag]"
        >
          <InputGroupInput
            ref={inputRef}
            aria-label="Address"
            // `preview.focusUrl` finds the URL bar by this attribute.
            data-preview-url-input=""
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listboxId : undefined}
            aria-activedescendant={
              open && active >= 0 ? suggestionOptionId(listboxId, active) : undefined
            }
            value={editing ? draft : url}
            onChange={(event) => {
              setDraft(event.target.value)
              setActiveIndex(-1)
            }}
            onFocus={() => {
              setDraft(url)
              changeEditing(true)
              queueMicrotask(() => inputRef.current?.select())
            }}
            onBlur={() => changeEditing(false)}
            onKeyDown={(event) => {
              if (open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault()
                setActiveIndex(
                  moveSuggestionIndex(active, event.key === 'ArrowDown' ? 1 : -1, shown.length)
                )
                return
              }
              if (event.key === 'Enter') {
                const highlighted = active >= 0 ? shown[active] : undefined
                if (highlighted) {
                  event.preventDefault()
                  openSuggestion(highlighted)
                } else {
                  submit(event)
                }
              }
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
        {open ? (
          <AddressSuggestions
            id={listboxId}
            anchor={groupRef}
            servers={shown}
            activeIndex={active}
            onHighlight={setActiveIndex}
            onPick={openSuggestion}
          />
        ) : null}
        {pick ? (
          <ToolbarButton
            label="Pick element"
            disabled={pick.disabled}
            pressed={pick.pressed}
            onClick={pick.onToggle}
          >
            <SquareMousePointerIcon />
          </ToolbarButton>
        ) : null}
        {trailing}
      </form>
      <div
        aria-hidden
        data-loading={loading}
        className="preview-loading-progress pointer-events-none absolute bottom-0 left-0 z-10 h-0.5 w-full origin-left rounded-r-full bg-primary"
        style={{ boxShadow: '0 0 6px 1px var(--color-ring)' }}
      />
    </>
  )
}
