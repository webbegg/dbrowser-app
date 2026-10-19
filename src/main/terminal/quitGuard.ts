/**
 * Makes the app's quit wait for asynchronous cleanup (ending the shells).
 * The first `will-quit` is cancelled and starts `stop`; quits arriving while
 * it runs are cancelled too and change nothing; once `stop` settles, or
 * `timeoutMs` passed without it settling, `quit` runs and every later
 * `will-quit` goes through. A stop that hangs therefore delays the quit by
 * at most the timeout instead of blocking it forever.
 */

export interface QuitGuardOptions {
  /** The cleanup to wait for; it runs once. */
  readonly stop: () => Promise<void>
  /** Quits for real (Electron: `app.quit()`). */
  readonly quit: () => void
  /** The longest the quit waits for `stop`. */
  readonly timeoutMs: number
  /** Receives a failed or timed-out stop; it does not prevent the quit. */
  readonly onError?: (cause: unknown) => void
}

/** The parts of Electron's `will-quit` event the guard uses. */
export interface QuitEvent {
  preventDefault(): void
}

export function createQuitGuard(options: QuitGuardOptions): (event: QuitEvent) => void {
  const { stop, quit, timeoutMs, onError } = options
  let state: 'idle' | 'stopping' | 'stopped' = 'idle'

  async function stopWithin(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Stopping took longer than ${timeoutMs} ms.`)),
        timeoutMs
      )
    })
    try {
      await Promise.race([stop(), timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  return (event) => {
    if (state === 'stopped') return
    event.preventDefault()
    if (state === 'stopping') return
    state = 'stopping'
    void stopWithin()
      .catch((cause: unknown) => onError?.(cause))
      .finally(() => {
        state = 'stopped'
        quit()
      })
  }
}
