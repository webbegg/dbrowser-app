// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * How a terminal's shell is chosen and what environment it gets. Both are
 * pure so the terminal service and its tests share them.
 *
 * The environment is the user's (main's `process.env`, whose PATH the login
 * shell already repaired) minus what Electron, electron-vite and dbrowser put
 * there for themselves: a dev server started in a terminal must not inherit
 * dbrowser's own `PORT`, `NODE_ENV`, `NODE_OPTIONS` or `VITE_*` values.
 *
 * dbrowser changes from upstream: the blocklist adds the electron-vite dev
 * variables and dbrowser's own `DBROWSER_*` keys, `TERM` and `BROWSER` are
 * set too, and the shell is picked by checking that the file exists instead
 * of retrying spawns.
 */
import { existsSync } from 'node:fs'

export interface TerminalShell {
  readonly file: string
  readonly args: readonly string[]
}

/** Variables removed from every terminal environment (compared upper-cased). */
const TERMINAL_ENV_BLOCKLIST = new Set([
  'ELECTRON_RENDERER_URL',
  'ELECTRON_RENDERER_PORT',
  'ELECTRON_RUN_AS_NODE',
  // Set by `electron-vite dev` for the app it launches.
  'ELECTRON_ENTRY',
  'ELECTRON_CLI_ARGS',
  'ELECTRON_EXEC_PATH',
  'ELECTRON_MAJOR_VER',
  'NODE_ENV_ELECTRON_VITE',
  'NO_SANDBOX',
  'REMOTE_DEBUGGING_PORT',
  'PORT',
  'NODE_OPTIONS',
  'NODE_ENV'
])

/** Prefixes removed from every terminal environment (compared upper-cased). */
const TERMINAL_ENV_BLOCKED_PREFIXES = [
  'VITE_',
  'MAIN_VITE_',
  'PRELOAD_VITE_',
  'RENDERER_VITE_',
  'DBROWSER_'
]

/** Set on every terminal, before the extra environment (which may override them). */
const TERMINAL_ENV_DEFAULTS = {
  TERM: 'xterm-256color',
  COLORTERM: 'truecolor',
  // Dev servers (Vite `--open`, CRA) must not open the system browser.
  BROWSER: 'none'
} as const

function isBlockedEnvKey(key: string): boolean {
  const upper = key.toUpperCase()
  return (
    TERMINAL_ENV_BLOCKLIST.has(upper) ||
    TERMINAL_ENV_BLOCKED_PREFIXES.some((prefix) => upper.startsWith(prefix))
  )
}

/** Windows variable names are case-insensitive: assign over an existing spelling. */
function assignEnv(
  env: Record<string, string>,
  key: string,
  value: string,
  platform: NodeJS.Platform
): void {
  const existing =
    platform === 'win32'
      ? Object.keys(env).find((candidate) => candidate.toUpperCase() === key.toUpperCase())
      : undefined
  env[existing ?? key] = value
}

/**
 * The environment a terminal spawns with: `baseEnv` without the blocked
 * variables, then the terminal defaults, then `extraEnv` (a project's own
 * variables, which win over everything).
 */
export function buildTerminalEnv(
  baseEnv: NodeJS.ProcessEnv,
  extraEnv: Readonly<Record<string, string>>,
  platform: NodeJS.Platform = process.platform
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined || isBlockedEnvKey(key)) continue
    env[key] = value
  }
  for (const [key, value] of Object.entries(TERMINAL_ENV_DEFAULTS)) {
    assignEnv(env, key, value, platform)
  }
  for (const [key, value] of Object.entries(extraEnv)) {
    assignEnv(env, key, value, platform)
  }
  return env
}

/** The variable dbrowser's terminals carry the MCP bearer token in (Codex reads it by name). */
export const DBROWSER_MCP_TOKEN_ENV = 'DBROWSER_MCP_TOKEN'

/**
 * What a project's terminal gets so an agent started there finds dbrowser:
 * the MCP URL, the terminal's project id (tools default to the project on
 * screen, which may be another one) and the bearer token. The token is
 * there because Codex can only take a bearer token from an environment
 * variable (`codex mcp add --bearer-token-env-var`), so a Codex started in
 * a dbrowser terminal connects without the token on disk. It lives only in
 * main and the pty host's spawn request; the renderer never sees it.
 * Nothing while the server is not running.
 */
export function dbrowserAgentEnv(
  connection: { readonly url: string; readonly token: string } | null,
  projectId: string
): Record<string, string> {
  if (connection === null) return {}
  return {
    DBROWSER_MCP_URL: connection.url,
    [DBROWSER_MCP_TOKEN_ENV]: connection.token,
    DBROWSER_PROJECT_ID: projectId
  }
}

export interface ResolveTerminalShellInput {
  readonly env: NodeJS.ProcessEnv
  readonly platform: NodeJS.Platform
  readonly fileExists?: (path: string) => boolean
}

function readEnv(env: NodeJS.ProcessEnv, name: string, platform: NodeJS.Platform): string | null {
  const key =
    platform === 'win32'
      ? Object.keys(env).find((candidate) => candidate.toUpperCase() === name)
      : name
  const value = key === undefined ? undefined : env[key]?.trim()
  return value ? value : null
}

function basename(path: string): string {
  return path.split(/[\\/]/).at(-1)?.toLowerCase() ?? ''
}

/**
 * Upstream's per-shell arguments. No login flag: the login shell's PATH is
 * already in main's environment, and an interactive shell reads the user's rc
 * file. zsh skips its reverse-video `%` marker for output without a final
 * newline, which would otherwise show up after every replay.
 */
function shellArgs(file: string, platform: NodeJS.Platform): string[] {
  const name = basename(file)
  if (platform === 'win32') {
    return name === 'powershell.exe' || name === 'pwsh.exe' ? ['-NoLogo'] : []
  }
  return name === 'zsh' ? ['-o', 'nopromptsp'] : []
}

/**
 * Arguments that make `shell` run one command line and exit. POSIX shells run
 * it as a login shell (`-lc`), so the user's profile (version managers,
 * PATH additions) applies as in their own terminal.
 */
export function commandShellArgs(
  shell: string,
  command: string,
  platform: NodeJS.Platform
): string[] {
  if (platform !== 'win32') return ['-lc', command]
  const name = basename(shell)
  if (name === 'powershell.exe' || name === 'pwsh.exe') {
    return ['-NoLogo', '-NoProfile', '-Command', command]
  }
  return ['/d', '/s', '/c', command]
}

/**
 * The user's shell: `$SHELL`, then `/bin/zsh`, `/bin/bash`, `/bin/sh` (the
 * first absolute path that exists; `/bin/sh` when none does). On Windows,
 * `COMSPEC`, then `powershell.exe`.
 */
export function resolveTerminalShell(input: ResolveTerminalShellInput): TerminalShell {
  const { env, platform } = input
  const fileExists = input.fileExists ?? existsSync
  if (platform === 'win32') {
    const file = readEnv(env, 'COMSPEC', platform) ?? 'powershell.exe'
    return { file, args: shellArgs(file, platform) }
  }
  const candidates = [readEnv(env, 'SHELL', platform), '/bin/zsh', '/bin/bash', '/bin/sh']
  const file =
    candidates.find(
      (candidate): candidate is string =>
        candidate !== null && candidate.startsWith('/') && fileExists(candidate)
    ) ?? '/bin/sh'
  return { file, args: shellArgs(file, platform) }
}
