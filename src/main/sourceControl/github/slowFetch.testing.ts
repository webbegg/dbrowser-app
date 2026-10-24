// Test helper: a scripted fetch for the transport's timeout tests.
/**
 * A fetch that behaves like the real one on abort: it answers after
 * `headerMs`, then sends `chunks` kilobytes `intervalMs` apart, and the
 * signal fails both the wait for headers and the body stream.
 */
export function slowFetch(options: {
  readonly headerMs?: number
  readonly chunks: number
  readonly intervalMs: number
}): typeof globalThis.fetch {
  return async (_url, init) => {
    const signal = init?.signal ?? undefined
    const onAbort = (run: () => void): void => {
      if (signal?.aborted) run()
      else signal?.addEventListener('abort', run, { once: true })
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, options.headerMs ?? 0)
      onAbort(() => {
        clearTimeout(timer)
        reject(signal?.reason)
      })
    })
    let sent = 0
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          return new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              sent += 1
              if (sent > options.chunks) controller.close()
              else controller.enqueue(new TextEncoder().encode('x'.repeat(1024)))
              resolve()
            }, options.intervalMs)
            onAbort(() => {
              clearTimeout(timer)
              try {
                controller.error(signal?.reason)
              } catch {
                // Already closed.
              }
              resolve()
            })
          })
        }
      },
      { highWaterMark: 0 }
    )
    return new Response(stream, { status: 200 })
  }
}
