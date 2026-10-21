/**
 * Where the browser guests' preload is: `out/preload/guest.js`, emitted by
 * the preload build (`electron.vite.config.ts`) next to the app window's
 * `index.js`, in development (`electron-vite dev`) and in the packaged app
 * alike. Main checks the file once at startup; without it guests get no
 * preload and element pick reports itself unavailable.
 */
import { join } from 'node:path'

/** The guest preload relative to the main bundle's directory (`out/main`). */
export const GUEST_PRELOAD_PATH_FROM_MAIN = join('..', 'preload', 'guest.js')

/** The guest preload's absolute path, or null (with a warning) when it is missing. */
export function resolveGuestPreload(
  mainDir: string,
  exists: (path: string) => boolean,
  warn: (message: string) => void = (message) => console.warn(message)
): string | null {
  const path = join(mainDir, GUEST_PRELOAD_PATH_FROM_MAIN)
  if (exists(path)) return path
  warn(`The browser guest preload is missing (${path}); element pick is unavailable.`)
  return null
}
