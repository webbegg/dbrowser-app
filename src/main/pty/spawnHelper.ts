// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * node-pty starts every POSIX pty through a small `spawn-helper` binary. The
 * shipped prebuilds lose its executable bit on install (node-pty 1.1.0 ships
 * it as 0644), and every spawn then fails with `posix_spawnp failed.`, so the
 * pty host marks it executable before the first spawn. Best-effort: a
 * read-only install keeps whatever mode it has.
 */
import { join } from 'node:path'

export interface SpawnHelperFs {
  existsSync(path: string): boolean
  chmodSync(path: string, mode: number): void
}

export interface SpawnHelperEnvironment {
  readonly platform: NodeJS.Platform
  readonly arch: string
  readonly fs: SpawnHelperFs
}

/**
 * Native files are unpacked next to `app.asar` when packaged (see
 * `asarUnpack` in electron-builder.yml); node-pty itself rewrites its helper
 * path the same way.
 */
function toUnpackedPath(path: string): string {
  return path.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked')
}

/** Helper locations in the order node-pty loads its native module. */
export function spawnHelperCandidates(
  packageDir: string,
  platform: string,
  arch: string
): string[] {
  const dir = toUnpackedPath(packageDir)
  return [
    join(dir, 'build', 'Release', 'spawn-helper'),
    join(dir, 'build', 'Debug', 'spawn-helper'),
    join(dir, 'prebuilds', `${platform}-${arch}`, 'spawn-helper')
  ]
}

/** Returns the helper path it marked executable, or `null` when none applies. */
export function ensureSpawnHelperExecutable(
  packageDir: string,
  environment: SpawnHelperEnvironment
): string | null {
  if (environment.platform === 'win32') return null
  const helper = spawnHelperCandidates(packageDir, environment.platform, environment.arch).find(
    (candidate) => environment.fs.existsSync(candidate)
  )
  if (!helper) return null
  try {
    environment.fs.chmodSync(helper, 0o755)
  } catch {
    // Read-only install: spawning reports the failure if the mode is wrong.
  }
  return helper
}
