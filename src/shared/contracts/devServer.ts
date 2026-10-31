/**
 * A project's dev server between the renderer and the main process. Main
 * detects how the project runs (Vite, its package manager and dev script),
 * keeps one dev server per project and pushes its state; the output streams
 * through the terminal channel, in the command session named by
 * `terminalId`, which the right panel attaches to like any terminal.
 *
 * The renderer only names a project: main resolves the folder, the commands
 * and the environment. Every input from the renderer goes through the
 * decoders below, which return `null` for malformed input and fresh objects
 * with only the known fields otherwise.
 */

export type DevServerPackageManager = 'npm' | 'pnpm' | 'bun' | 'yarn'

/** Only these exact script names are ever run; script bodies are never read. */
export type DevServerScript = 'dev' | 'serve' | 'start'

export type DevServerRunErrorCode =
  | 'SPAWN_FAILED'
  | 'INSTALL_FAILED'
  | 'DEV_EXITED'
  | 'URL_TIMEOUT'
  | 'URL_NOT_LOOPBACK'
  | 'PROBE_TIMEOUT'

/** Why a project cannot run a dev server. */
export type DevServerProjectErrorCode =
  'NO_PACKAGE_JSON' | 'INVALID_PACKAGE_JSON' | 'NOT_VITE' | 'NO_DEV_SCRIPT'

/**
 * idle → installing (when `node_modules` is missing) → starting → running,
 * or stopped (the user stopped it) or error (it failed or exited by itself).
 * `running` is reached only once the local URL answered HTTP.
 */
export type DevServerState =
  | { readonly status: 'idle' }
  | { readonly status: 'installing' }
  | { readonly status: 'starting' }
  | { readonly status: 'running'; readonly url: string }
  | { readonly status: 'stopped'; readonly exitCode: number | null }
  | {
      readonly status: 'error'
      readonly code: DevServerRunErrorCode
      readonly message: string
      readonly exitCode: number | null
    }

export type DevServerStatus = DevServerState['status']

/** How a project runs; the commands are shown verbatim in the trust prompt. */
export interface DevServerPlan {
  readonly packageManager: DevServerPackageManager
  readonly script: DevServerScript
  readonly installCommand: string
  readonly devCommand: string
  /** `node_modules` is missing, so a start installs first. */
  readonly needsInstall: boolean
}

export interface DevServerProblem {
  readonly code: DevServerProjectErrorCode
  readonly message: string
}

/** What `getDevServer` (and every action) answers. */
export interface DevServerSnapshot {
  readonly projectId: string
  /** The command session holding the output; the drawer attaches to it. */
  readonly terminalId: string
  readonly state: DevServerState
  /** `null` when the project cannot run; `problem` then says why. */
  readonly plan: DevServerPlan | null
  readonly problem: DevServerProblem | null
  /** Whether the user allowed running this project's commands. */
  readonly trusted: boolean
}

/** The input of every dev server action. */
export interface DevServerProjectInput {
  readonly projectId: string
}

/** Pushed on every state change of any project's dev server. */
export interface DevServerEvent {
  readonly type: 'state'
  readonly projectId: string
  readonly state: DevServerState
}

/** Longest accepted project id (matches the other project inputs). */
export const MAX_DEV_SERVER_PROJECT_ID_LENGTH = 200
/** Longest accepted dev server URL. */
export const MAX_DEV_SERVER_URL_LENGTH = 2048

const RUN_ERROR_CODES: ReadonlySet<string> = new Set<DevServerRunErrorCode>([
  'SPAWN_FAILED',
  'INSTALL_FAILED',
  'DEV_EXITED',
  'URL_TIMEOUT',
  'URL_NOT_LOOPBACK',
  'PROBE_TIMEOUT'
])

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isProjectId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_DEV_SERVER_PROJECT_ID_LENGTH
  )
}

function isExitCode(value: unknown): value is number | null {
  return value === null || Number.isInteger(value)
}

function isHttpUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_DEV_SERVER_URL_LENGTH &&
    /^https?:\/\/\S+$/i.test(value)
  )
}

export function isDevServerActive(state: DevServerState): boolean {
  return state.status === 'installing' || state.status === 'starting' || state.status === 'running'
}

export function decodeDevServerProjectInput(value: unknown): DevServerProjectInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  return { projectId: value.projectId }
}

export function decodeDevServerState(value: unknown): DevServerState | null {
  if (!isRecord(value)) return null
  switch (value.status) {
    case 'idle':
    case 'installing':
    case 'starting':
      return { status: value.status }
    case 'running':
      return isHttpUrl(value.url) ? { status: 'running', url: value.url } : null
    case 'stopped':
      return isExitCode(value.exitCode) ? { status: 'stopped', exitCode: value.exitCode } : null
    case 'error': {
      const { code, message, exitCode } = value
      if (typeof code !== 'string' || !RUN_ERROR_CODES.has(code)) return null
      if (typeof message !== 'string' || !isExitCode(exitCode)) return null
      return { status: 'error', code: code as DevServerRunErrorCode, message, exitCode }
    }
    default:
      return null
  }
}

export function decodeDevServerEvent(value: unknown): DevServerEvent | null {
  if (!isRecord(value) || value.type !== 'state' || !isProjectId(value.projectId)) return null
  const state = decodeDevServerState(value.state)
  return state ? { type: 'state', projectId: value.projectId, state } : null
}
