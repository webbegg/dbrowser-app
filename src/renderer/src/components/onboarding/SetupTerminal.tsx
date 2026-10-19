/**
 * A provider's inline install or sign-in terminal on the Agents step. Main
 * opens the shell in the user's home folder and types the vendor command at
 * the prompt without running it; the user reviews it and presses Enter.
 * Closing it (or exiting the shell) ends the session and re-checks the
 * provider (see `setupTerminalStore`).
 */
import { XIcon } from 'lucide-react'
import { useMemo } from 'react'

import type { ServerProviderKind } from '@shared/contracts/provider'
import { useXtermTheme } from '../terminal/useXtermTheme'
import { XtermPane, type XtermSessionSource } from '../terminal/XtermPane'
import { Button } from '../ui/button'
import { Spinner } from '../ui/spinner'
import {
  useSetupTerminalStore,
  type SetupTerminal as SetupTerminalEntry
} from '@renderer/setupTerminalStore'

export function SetupTerminal({
  id,
  provider,
  displayName,
  terminal
}: {
  readonly id: string
  readonly provider: ServerProviderKind
  readonly displayName: string
  readonly terminal: SetupTerminalEntry
}): React.JSX.Element {
  const xtermTheme = useXtermTheme()
  const source = useMemo<XtermSessionSource>(
    () => ({
      attach: (size, view) => useSetupTerminalStore.getState().attach({ provider, ...size }, view),
      write: (data) => useSetupTerminalStore.getState().write(provider, data),
      resize: (cols, rows) => useSetupTerminalStore.getState().resize(provider, cols, rows)
    }),
    [provider]
  )
  const failed = terminal.status === 'exited'
  const title =
    terminal.action === 'install' ? `Install ${displayName}` : `Sign in to ${displayName}`

  return (
    <section
      id={id}
      aria-label={title}
      className="mt-3 overflow-hidden rounded-md border border-border"
    >
      <div className="flex items-center gap-2 border-border border-b bg-muted/40 px-3 py-1.5">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {failed
            ? (terminal.error ?? 'The terminal could not start.')
            : 'Review the command, then press Enter to run it. Close the terminal when you are done.'}
        </p>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={`Close the ${displayName} terminal`}
          onClick={() => void useSetupTerminalStore.getState().close(provider)}
        >
          <XIcon />
        </Button>
      </div>
      <div className="relative h-56" style={{ backgroundColor: xtermTheme.background }}>
        <XtermPane
          sessionKey={terminal.terminalId}
          source={source}
          theme={xtermTheme}
          focusOnAttach
          disableStdin={failed}
          className="size-full py-1 ps-2"
        />
        {terminal.status === 'starting' ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-muted-foreground text-xs">
            <Spinner size="sm" />
            Starting shell…
          </div>
        ) : null}
      </div>
    </section>
  )
}
