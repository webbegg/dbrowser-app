/**
 * The app window's own key handling, in place of electron-toolkit's
 * `optimizer.watchWindowShortcuts`. That helper calls `preventDefault` on
 * Cmd/Ctrl+R and the DevTools chords (packaged builds) and on Cmd/Ctrl+- and
 * Cmd/Ctrl+Shift+= (every build), which hides them from the page too, so the
 * browser's shortcuts typed in its URL bar (reload, zoom out, DevTools) never
 * reached the renderer.
 *
 * Here the page sees every key and only the application menu ignores those
 * chords: the renderer runs the browser command while the browser has focus
 * (`previewFocus`) and nothing otherwise, so outside the browser the app is
 * still never reloaded, inspected (packaged builds) or zoomed out through
 * them, as before. F12 still toggles the window's DevTools in development.
 */

/** The fields of Electron's `Input` read here. */
export interface HostInput {
  readonly type: string
  readonly key: string
  readonly code: string
  readonly meta: boolean
  readonly control: boolean
  readonly shift: boolean
  readonly alt: boolean
}

/** The `WebContents` methods used here. */
export interface HostWindowContents {
  on(
    event: 'before-input-event',
    listener: (event: { preventDefault: () => void }, input: HostInput) => void
  ): unknown
  setIgnoreMenuShortcuts(ignore: boolean): void
  isDevToolsOpened(): boolean
  openDevTools(options: { mode: 'undocked' }): void
  closeDevTools(): void
}

export interface HostShortcutOptions {
  /** A development run (`is.dev`): reload and DevTools stay with the menu. */
  readonly dev: boolean
}

/**
 * What the window does with a key: `ignoreMenu` keeps the key from the
 * application menu (the page still gets it), `default` lets the menu act
 * after the page, `none` leaves the menu as the last key down left it.
 */
export type HostKeyDecision = 'toggleDevTools' | 'ignoreMenu' | 'default' | 'none'

export function hostKeyDecision(input: HostInput, options: HostShortcutOptions): HostKeyDecision {
  if (input.type !== 'keyDown') return 'none'
  const mod = input.control || input.meta
  if (options.dev) {
    if (input.code === 'F12') return 'toggleDevTools'
  } else {
    if (input.code === 'KeyR' && mod) return 'ignoreMenu'
    if (input.code === 'KeyI' && ((input.alt && input.meta) || (input.control && input.shift))) {
      return 'ignoreMenu'
    }
  }
  if (input.code === 'Minus' && mod) return 'ignoreMenu'
  if (input.code === 'Equal' && input.shift && mod) return 'ignoreMenu'
  return 'default'
}

export function watchHostWindowShortcuts(
  contents: HostWindowContents,
  options: HostShortcutOptions
): void {
  contents.on('before-input-event', (_event, input) => {
    const decision = hostKeyDecision(input, options)
    if (decision === 'none') return
    if (decision === 'toggleDevTools') {
      if (contents.isDevToolsOpened()) contents.closeDevTools()
      else contents.openDevTools({ mode: 'undocked' })
    }
    contents.setIgnoreMenuShortcuts(decision === 'ignoreMenu')
  })
}
