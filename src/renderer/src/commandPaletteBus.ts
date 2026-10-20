// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.

// Tiny event bus allowing components to programmatically open the command palette
// without owning its React state.
const COMMAND_PALETTE_OPEN_EVENT = 'dbrowser:open-command-palette'

export interface CommandPaletteOpenDetail {
  readonly open?: 'add-project'
  readonly query?: string
}

export function openCommandPalette(detail?: CommandPaletteOpenDetail): void {
  window.dispatchEvent(new CustomEvent(COMMAND_PALETTE_OPEN_EVENT, detail ? { detail } : undefined))
}

export function onOpenCommandPalette(
  listener: (detail: CommandPaletteOpenDetail) => void
): () => void {
  const handler = (event: Event) => {
    listener((event as CustomEvent<CommandPaletteOpenDetail>).detail ?? {})
  }
  window.addEventListener(COMMAND_PALETTE_OPEN_EVENT, handler)
  return () => window.removeEventListener(COMMAND_PALETTE_OPEN_EVENT, handler)
}

/** Read at event time so consumers do not subscribe to transient dialog state. */
export function isCommandPaletteOpen(): boolean {
  return (
    typeof document !== 'undefined' && document.querySelector('[data-command-palette]') !== null
  )
}
