/**
 * The xterm surface of one terminal session, shared by the Terminal tab and
 * onboarding's setup terminals. Mounting attaches to the session through
 * `source` at the fitted size, replays its snapshot, then streams live
 * output; keystrokes and size changes go back through `source`. Unmounting
 * disposes xterm only: the session keeps running in the main process.
 */
import '@xterm/xterm/css/xterm.css'

import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal, type ITheme } from '@xterm/xterm'
import { useEffect, useRef } from 'react'

import { DEFAULT_RESOLVED_KEYBINDINGS, resolveShortcutCommand } from '@shared/keybindings'
import type { TerminalViewHandle } from '@renderer/terminalStore'

const FALLBACK_FONT_FAMILY =
  "ui-monospace, 'SF Mono', 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace"
const FONT_SIZE = 12
const FALLBACK_SIZE = { cols: 80, rows: 24 }
/** Links the terminal may open (in the system browser, via the window open handler). */
const OPENABLE_LINK = /^https?:\/\//i

/** Where a pane's session lives: a terminal tab or a setup terminal. */
export interface XtermSessionSource {
  /** Opens (or re-attaches to) the session at this size; returns the detach function. */
  attach(
    size: { readonly cols: number; readonly rows: number },
    view: TerminalViewHandle
  ): () => void
  write(data: string): void
  resize(cols: number, rows: number): void
}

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

export function XtermPane({
  sessionKey,
  source,
  theme,
  focusOnAttach,
  disableStdin,
  className
}: {
  /** The pane re-attaches whenever this changes (another session or a restart). */
  sessionKey: string
  source: XtermSessionSource
  theme: ITheme
  /** Focuses the terminal once the session is attached. */
  focusOnAttach: boolean
  /** Ignores keystrokes (the session exited). */
  disableStdin: boolean
  className?: string
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  // Read at attach time; later changes go through the effects below.
  const sourceRef = useRef(source)
  const themeRef = useRef(theme)
  const focusRef = useRef(focusOnAttach)
  useEffect(() => {
    sourceRef.current = source
    focusRef.current = focusOnAttach
  }, [source, focusOnAttach])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const terminal = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      fontFamily: monospaceFontFamily(),
      fontSize: FONT_SIZE,
      scrollback: 5_000,
      theme: themeRef.current
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.loadAddon(new WebLinksAddon(openLink))
    terminal.loadAddon(new Unicode11Addon())
    terminal.unicode.activeVersion = '11'
    // Let the terminal toggle reach the window listener instead of the shell.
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
      sourceRef.current.resize(sentSize.cols, sentSize.rows)
    }

    const input = terminal.onData((data) => sourceRef.current.write(data))

    const detach = sourceRef.current.attach(
      {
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

    // Refit at most once per frame while the container or window is resized.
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
  }, [sessionKey])

  useEffect(() => {
    themeRef.current = theme
    const terminal = terminalRef.current
    if (terminal) terminal.options.theme = theme
  }, [theme])

  useEffect(() => {
    const terminal = terminalRef.current
    if (terminal) terminal.options.disableStdin = disableStdin
  }, [disableStdin])

  return <div ref={containerRef} className={className} />
}
