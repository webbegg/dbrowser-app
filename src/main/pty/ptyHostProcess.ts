/**
 * Forks the real pty host utility process. electron.vite.config.ts builds
 * `ptyHost.ts` as an explicit rollup input, `out/main/ptyHost.js`, next to
 * `index.js`, so it is never part of the main bundle; this module only knows
 * that path (no `?modulePath` import). Kept apart from `ptyHostClient.ts` so
 * the client stays testable without Electron.
 */
import { utilityProcess } from 'electron'
import { join } from 'node:path'
import type { PtyHostChild } from './ptyHostClient'

export const PTY_HOST_ENTRY = join(__dirname, 'ptyHost.js')

export function forkPtyHost(): PtyHostChild {
  const child = utilityProcess.fork(PTY_HOST_ENTRY, [], { serviceName: 'dbrowser pty host' })
  return {
    postMessage: (message) => child.postMessage(message),
    onMessage: (listener) => {
      child.on('message', listener)
    },
    onExit: (listener) => {
      child.on('exit', listener)
    },
    kill: () => {
      child.kill()
    }
  }
}
