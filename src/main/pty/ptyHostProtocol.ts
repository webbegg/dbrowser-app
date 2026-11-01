/**
 * Messages between Electron main and the pty host utility process. Both sides
 * decode what they receive with the guards below instead of trusting the
 * other process: a malformed message decodes to `null` and is reported, never
 * acted on. Decoders return fresh objects with only the known fields.
 */

export interface PtySpawnRequest {
  readonly type: 'spawn'
  readonly id: string
  readonly file: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
  readonly cols: number
  readonly rows: number
}

export interface PtyWriteRequest {
  readonly type: 'write'
  readonly id: string
  readonly data: string
}

export interface PtyResizeRequest {
  readonly type: 'resize'
  readonly id: string
  readonly cols: number
  readonly rows: number
}

export interface PtyKillRequest {
  readonly type: 'kill'
  readonly id: string
  /** A POSIX signal name such as `SIGTERM`; node-pty's default when omitted. */
  readonly signal?: string
  /**
   * Signals the pty's whole process group (`SIGTERM` when `signal` is
   * omitted), so a command's children end with it. On Windows, a plain kill.
   */
  readonly group?: true
}

/** Asks for the pty's foreground process; the host answers with a `foreground` event. */
export interface PtyForegroundRequest {
  readonly type: 'foreground'
  readonly id: string
}

export type PtyHostRequest =
  PtySpawnRequest | PtyWriteRequest | PtyResizeRequest | PtyKillRequest | PtyForegroundRequest

export interface PtySpawnedEvent {
  readonly type: 'spawned'
  readonly id: string
  readonly pid: number
}

export interface PtyDataEvent {
  readonly type: 'data'
  readonly id: string
  readonly data: string
}

export interface PtyExitEvent {
  readonly type: 'exit'
  readonly id: string
  readonly exitCode: number
  /** The signal number that ended the process, `null` for a normal exit. */
  readonly signal: number | null
}

export interface PtyErrorEvent {
  readonly type: 'error'
  /** The session the error belongs to; absent for host-level errors. */
  readonly id?: string
  readonly message: string
}

export interface PtyForegroundEvent {
  readonly type: 'foreground'
  readonly id: string
  /** node-pty's name of the foreground process; `null` when it cannot tell. */
  readonly process: string | null
}

export type PtyHostEvent =
  PtySpawnedEvent | PtyDataEvent | PtyExitEvent | PtyErrorEvent | PtyForegroundEvent

/** Longest accepted session id. */
export const MAX_PTY_ID_LENGTH = 200
/** Largest accepted terminal width or height, in cells. */
export const MAX_PTY_DIMENSION = 4096
/** Longest accepted foreground process name. */
export const MAX_PTY_PROCESS_LENGTH = 1024

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PTY_ID_LENGTH
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isDimension(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_PTY_DIMENSION
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function decodeEnv(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null
  const env: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'string') return null
    env[key] = entry
  }
  return env
}

const SIGNAL_NAME = /^SIG[A-Z0-9]+$/

export function decodePtyHostRequest(value: unknown): PtyHostRequest | null {
  if (!isRecord(value) || !isId(value.id)) return null
  const id = value.id
  switch (value.type) {
    case 'spawn': {
      const env = decodeEnv(value.env)
      if (
        !isNonEmptyString(value.file) ||
        !isStringArray(value.args) ||
        !isNonEmptyString(value.cwd) ||
        env === null ||
        !isDimension(value.cols) ||
        !isDimension(value.rows)
      ) {
        return null
      }
      return {
        type: 'spawn',
        id,
        file: value.file,
        args: [...value.args],
        cwd: value.cwd,
        env,
        cols: value.cols,
        rows: value.rows
      }
    }
    case 'write':
      return typeof value.data === 'string' ? { type: 'write', id, data: value.data } : null
    case 'resize':
      return isDimension(value.cols) && isDimension(value.rows)
        ? { type: 'resize', id, cols: value.cols, rows: value.rows }
        : null
    case 'foreground':
      return { type: 'foreground', id }
    case 'kill': {
      if (value.group !== undefined && typeof value.group !== 'boolean') return null
      const group = value.group === true ? { group: true as const } : {}
      if (value.signal === undefined) return { type: 'kill', id, ...group }
      return typeof value.signal === 'string' && SIGNAL_NAME.test(value.signal)
        ? { type: 'kill', id, signal: value.signal, ...group }
        : null
    }
    default:
      return null
  }
}

export function decodePtyHostEvent(value: unknown): PtyHostEvent | null {
  if (!isRecord(value)) return null
  if (value.type === 'error') {
    if (typeof value.message !== 'string') return null
    if (value.id === undefined) return { type: 'error', message: value.message }
    return isId(value.id) ? { type: 'error', id: value.id, message: value.message } : null
  }
  if (!isId(value.id)) return null
  const id = value.id
  switch (value.type) {
    case 'spawned':
      return Number.isInteger(value.pid) && (value.pid as number) > 0
        ? { type: 'spawned', id, pid: value.pid as number }
        : null
    case 'data':
      return typeof value.data === 'string' ? { type: 'data', id, data: value.data } : null
    case 'foreground': {
      const name = value.process
      if (name === null) return { type: 'foreground', id, process: null }
      return typeof name === 'string' && name.length <= MAX_PTY_PROCESS_LENGTH
        ? { type: 'foreground', id, process: name }
        : null
    }
    case 'exit': {
      const signal = value.signal
      if (!Number.isInteger(value.exitCode)) return null
      if (signal !== null && !Number.isInteger(signal)) return null
      return {
        type: 'exit',
        id,
        exitCode: value.exitCode as number,
        signal: signal as number | null
      }
    }
    default:
      return null
  }
}
