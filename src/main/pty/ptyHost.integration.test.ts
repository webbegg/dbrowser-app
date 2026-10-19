/**
 * Loads the real node-pty prebuild in the Vitest Node process through the
 * same loader the utility process uses, and runs a real command in a PTY.
 */
import { describe, expect, it } from 'vitest'
import { createPtyHost, loadNodePty } from './ptyHost'
import type { PtyHostEvent } from './ptyHostProtocol'

function stringEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') env[key] = value
  }
  return env
}

describe.skipIf(process.platform === 'win32')('pty host with the real node-pty', () => {
  it('runs a command in a pty and reports its output and exit code', async () => {
    const events: PtyHostEvent[] = []
    const exited = new Promise<void>((resolve) => {
      const host = createPtyHost({
        loadPty: loadNodePty,
        post: (event) => {
          events.push(event)
          if (event.type === 'exit' || event.type === 'error') resolve()
        }
      })
      host.handleMessage({
        type: 'spawn',
        id: 'echo',
        file: '/bin/sh',
        args: ['-c', 'echo hello'],
        cwd: process.cwd(),
        env: stringEnv(),
        cols: 80,
        rows: 24
      })
    })

    await exited

    expect(events[0]).toMatchObject({ type: 'spawned', id: 'echo' })
    const output = events.flatMap((event) => (event.type === 'data' ? [event.data] : [])).join('')
    expect(output).toContain('hello')
    expect(events.at(-1)).toEqual({ type: 'exit', id: 'echo', exitCode: 0, signal: null })
  }, 10_000)
})
