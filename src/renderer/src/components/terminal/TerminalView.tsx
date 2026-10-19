/**
 * One terminal session rendered with xterm. Mounting opens the session (or
 * re-attaches to it) at the fitted size, replays its history, then streams
 * live output; keystrokes go back to the shell and size changes resize the
 * pty. Unmounting disposes xterm only: the shell keeps running in the main
 * process, and the next mount replays it.
 */
import '@xterm/xterm/css/xterm.css'

import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'
import { RotateCcwIcon, XIcon } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'

import { DEFAULT_RESOLVED_KEYBINDINGS, resolveShortcutCommand } from '@shared/keybindings'
import { Button } from '@renderer/components/ui/button'
import { Spinner } from '@renderer/components/ui/spinner'
import { useTheme } from '@renderer/hooks/useTheme'
import { useTerminalStore, type TerminalTab } from '@renderer/terminalStore'
import { resolveTerminalTheme } from './terminalTheme'

const FALLBACK_FONT_FAMILY =
  "ui-monospace, 'SF Mono', 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace"
const FONT_SIZE = 12
const FALLBACK_SIZE = { cols: 80, rows: 24 }
/** Links the terminal may open (in the system browser, via the window open handler). */
const OPENABLE_LINK = /^https?:\/\//i

/** The app's monospace stack (`--font-mono`), so the terminal matches code elsewhere. */
function monospaceFontFamily(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim()
  return value.length > 0 ? value : FALLBACK_FONT_FAMILY
}

function openLink(event: MouseEvent, uri: string): void {
  if (!OPENABLE_LINK.test(uri)) return
  event.preventDefault()
  window.open(uri, '_blank', 'noopener,noreferrer')
}

export function TerminalView({
  projectId,
  tab,
  focusOnAttach,
  onRestart,
  onClose
}: {
  projectId: string
  tab: TerminalTab
  /** Focuses the terminal once the session is attached. */
  focusOnAttach: boolean
  onRestart: () => void
  onClose: () => void
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const { theme, resolvedTheme } = useTheme()
  const xtermTheme = useMemo(
    () => resolveTerminalTheme(theme, resolvedTheme),
    [theme, resolvedTheme]
  )
  // Read once at mount; later changes go through the effect below.
  const initialTheme = useRef(xtermTheme)
  const focusRef = useRef(focusOnAttach)
  useEffect(() => {
    focusRef.current = focusOnAttach
  }, [focusOnAttach])
  const { terminalId } = tab

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const store = useTerminalStore.getState()
    const terminal = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      fontFamily: monospaceFontFamily(),
      fontSize: FONT_SIZE,
      scrollback: 5_000,
      theme: initialTheme.current
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.loadAddon(new WebLinksAddon(openLink))
    terminal.loadAddon(new Unicode11Addon())
    terminal.unicode.activeVersion = '11'
    // Let the drawer toggle reach the window listener instead of the shell.
    terminal.attachCustomKeyEventHandler(
      (event) =>
        resolveShortcutCommand(event, DEFAULT_RESOLVED_KEYBINDINGS, {
          context: { terminalFocus: true }
        }) !== 'terminal.toggle'
    )
    terminal.open(container)
    terminalRef.current = terminal

    const proposed = fit.proposeDimensions()
    if (proposed && proposed.cols > 0 && proposed.rows > 0) fit.fit()
    let sentSize = { cols: terminal.cols, rows: terminal.rows }
    let attached = false

    const sendSizeIfChanged = (): void => {
      if (!attached) return
      if (terminal.cols === sentSize.cols && terminal.rows === sentSize.rows) return
      sentSize = { cols: terminal.cols, rows: terminal.rows }
      useTerminalStore.getState().resizeTerminal(terminalId, sentSize.cols, sentSize.rows)
    }

    const input = terminal.onData((data) =>
      useTerminalStore.getState().writeTerminal(terminalId, data)
    )

    const detach = store.attachTerminal(
      {
        projectId,
        terminalId,
        cols: sentSize.cols > 0 ? sentSize.cols : FALLBACK_SIZE.cols,
        rows: sentSize.rows > 0 ? sentSize.rows : FALLBACK_SIZE.rows
      },
      {
        onSnapshot: (snapshot) => {
          terminal.reset()
          if (snapshot.history.length > 0) terminal.write(snapshot.history)
          attached = true
          // The view may have been resized while the open was in flight.
          sendSizeIfChanged()
          if (focusRef.current) terminal.focus()
        },
        write: (data) => terminal.write(data)
      }
    )

    // Refit at most once per frame while the drawer or window is resized.
    let frame: number | null = null
    const observer = new ResizeObserver(() => {
      if (frame !== null) return
      frame = requestAnimationFrame(() => {
        frame = null
        const next = fit.proposeDimensions()
        if (!next || next.cols <= 0 || next.rows <= 0) return
        if (next.cols === terminal.cols && next.rows === terminal.rows) return
        fit.fit()
        sendSizeIfChanged()
      })
    })
    observer.observe(container)

    return () => {
      observer.disconnect()
      if (frame !== null) cancelAnimationFrame(frame)
      detach()
      input.dispose()
      terminalRef.current = null
      terminal.dispose()
    }
  }, [projectId, terminalId])

  useEffect(() => {
    const terminal = terminalRef.current
    if (terminal) terminal.options.theme = xtermTheme
  }, [xtermTheme])

  const exited = tab.status === 'exited'
  useEffect(() => {
    const terminal = terminalRef.current
    if (terminal) terminal.options.disableStdin = exited
  }, [exited])

  const exitMessage =
    tab.error ??
    (tab.exitCode === null ? 'Process exited' : `Process exited (code ${tab.exitCode})`)

  return (
    <div
      className="relative flex size-full min-h-0 flex-col"
      style={{ backgroundColor: xtermTheme.background }}
    >
      <div ref={containerRef} className="min-h-0 flex-1 py-1 ps-2" />
      {tab.status === 'starting' ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-muted-foreground text-xs">
          <Spinner size="sm" />
          Starting shell…
        </div>
      ) : null}
      {exited ? (
        <div
          role="status"
          className="flex shrink-0 items-center gap-2 border-border border-t bg-background px-3 py-1.5 text-muted-foreground text-xs"
        >
          <span className="min-w-0 flex-1 truncate">{exitMessage}</span>
          <Button size="micro" variant="outline" onClick={onRestart}>
            <RotateCcwIcon />
            Restart
          </Button>
          <Button size="micro" variant="ghost" onClick={onClose}>
            <XIcon />
            Close
          </Button>
        </div>
      ) : null}
    </div>
  )
}
