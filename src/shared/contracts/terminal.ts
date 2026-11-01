/**
 * Terminal sessions between the renderer and the main process. Main owns
 * every pty and its history; a renderer opens (or re-attaches to) a session
 * by id and follows it through `TerminalEvent`s on one push channel.
 *
 * The renderer never chooses where or how a shell runs: it names a project,
 * and main resolves the folder, the shell and the environment. Every input
 * from the renderer goes through the decoders below, which return `null` for
 * malformed input and fresh objects with only the known fields otherwise.
 *
 * Attach ordering: before answering `open` for an existing session, main
 * emits that session's pending output, so every `output` event received
 * before the snapshot is already part of its `history`. A renderer drops
 * events for a terminal while its `open` is in flight, applies the snapshot,
 * then applies later events.
 *
 * Setup sessions (`setup-<provider>`) are the one exception to "the renderer
 * names a project": onboarding asks main for a provider's install or sign-in
 * shell by provider and action only (`SetupTerminalOpenInput`), and main
 * resolves the command, the folder (the user's home) and the environment.
 */
import { SERVER_PROVIDER_KINDS, type ServerProviderKind } from './provider'

export type TerminalStatus = 'running' | 'exited'

/** A session as `list` reports it: everything but the history. */
export interface TerminalSummary {
  readonly terminalId: string
  /** Empty for a setup session, which belongs to no project. */
  readonly projectId: string
  readonly status: TerminalStatus
  /** The shell's process id while it runs; `null` once it exited. */
  readonly pid: number | null
  /** The shell executable, e.g. `/bin/zsh`. */
  readonly shell: string
  /** `null` while running, and for a session ended by a pty host crash. */
  readonly exitCode: number | null
  /** The signal number that ended the shell, if any. */
  readonly signal: number | null
  /** ISO timestamp. */
  readonly createdAt: string
}

/** What `open` answers: the session plus its retained output, for replay. */
export interface TerminalSnapshot extends TerminalSummary {
  /**
   * The last output (bounded by lines and bytes), with terminal queries and
   * their replies removed so a replaying terminal does not answer them again.
   */
  readonly history: string
}

export interface TerminalOpenInput {
  readonly projectId: string
  /** Re-attaches to this session when it exists; otherwise a new session gets this id. */
  readonly terminalId?: string
  readonly cols: number
  readonly rows: number
}

export interface TerminalWriteInput {
  readonly terminalId: string
  readonly data: string
}

export interface TerminalResizeInput {
  readonly terminalId: string
  readonly cols: number
  readonly rows: number
}

export interface TerminalCloseInput {
  readonly terminalId: string
}

export interface TerminalListInput {
  readonly projectId: string
}

/** What onboarding can ask a setup shell for; main maps it to the vendor command. */
export const SETUP_TERMINAL_ACTIONS = ['install', 'login'] as const
export type SetupTerminalAction = (typeof SETUP_TERMINAL_ACTIONS)[number]

/**
 * Opens a provider's setup shell in the user's home folder, with the
 * action's command typed at the prompt (not run), or re-attaches to the one
 * already running for that provider.
 */
export interface SetupTerminalOpenInput {
  readonly provider: ServerProviderKind
  readonly action: SetupTerminalAction
  readonly cols: number
  readonly rows: number
}

/**
 * Opens the agent session in a workspace. The renderer names the workspace
 * and the size only; main checks it is the active one and resolves the
 * folder, the environment and the agent command.
 */
export interface AgentTerminalOpenInput {
  readonly projectId: string
  readonly cols: number
  readonly rows: number
}

export type TerminalEvent =
  /** Output coalesced over a few milliseconds; unfiltered. */
  | { readonly type: 'output'; readonly terminalId: string; readonly data: string }
  | {
      readonly type: 'exited'
      readonly terminalId: string
      readonly exitCode: number | null
      readonly signal: number | null
    }
  /** Something went wrong with a session (it is followed by `exited` when the session ended). */
  | { readonly type: 'error'; readonly terminalId: string; readonly message: string }

/** Longest accepted terminal id; ids use letters, digits, `-` and `_`. */
export const MAX_TERMINAL_ID_LENGTH = 64
/** Longest accepted project id (matches the other project inputs). */
export const MAX_TERMINAL_PROJECT_ID_LENGTH = 200
/** Largest accepted width or height, in cells (the pty host's own limit). */
export const MAX_TERMINAL_DIMENSION = 4096
/** Largest single write, in characters; a renderer splits bigger pastes. */
export const MAX_TERMINAL_WRITE_LENGTH = 1024 * 1024

/**
 * Ids with this prefix name the command sessions main runs itself (a
 * project's dev server). A renderer may attach to, type into and resize
 * them, but never creates, lists or closes them; renderers mint `term-` ids.
 */
export const RESERVED_TERMINAL_ID_PREFIX = 'dev-'
/**
 * Ids with this prefix name provider setup sessions (`setupTerminalId`).
 * Only main creates them, through `openSetupTerminal`; a renderer attaches
 * to, types into, resizes and closes them like its own shells.
 */
export const SETUP_TERMINAL_ID_PREFIX = 'setup-'

/**
 * Ids with this prefix name agent sessions: a shell in the active workspace
 * that main starts an agent CLI in, through `openAgentTerminal`. A renderer
 * attaches to, types into, resizes and closes them, but never lists them
 * with its own shells.
 */
export const AGENT_TERMINAL_ID_PREFIX = 'agent-'
/** The one Claude agent session: there is one active workspace at a time. */
export const CLAUDE_AGENT_TERMINAL_ID = `${AGENT_TERMINAL_ID_PREFIX}claude`

/** Ids only main creates: command, setup and agent sessions. */
export function isReservedTerminalId(terminalId: string): boolean {
  return (
    isCommandTerminalId(terminalId) ||
    isSetupTerminalId(terminalId) ||
    isAgentTerminalId(terminalId)
  )
}

export function isCommandTerminalId(terminalId: string): boolean {
  return terminalId.startsWith(RESERVED_TERMINAL_ID_PREFIX)
}

export function isSetupTerminalId(terminalId: string): boolean {
  return terminalId.startsWith(SETUP_TERMINAL_ID_PREFIX)
}

export function isAgentTerminalId(terminalId: string): boolean {
  return terminalId.startsWith(AGENT_TERMINAL_ID_PREFIX)
}

/** The one setup session of a provider. */
export function setupTerminalId(provider: ServerProviderKind): string {
  return `${SETUP_TERMINAL_ID_PREFIX}${provider}`
}

type UnknownRecord = Record<string, unknown>

const TERMINAL_ID = /^[A-Za-z0-9_-]+$/

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTerminalId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_TERMINAL_ID_LENGTH &&
    TERMINAL_ID.test(value)
  )
}

function isProjectId(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= MAX_TERMINAL_PROJECT_ID_LENGTH
  )
}

function isDimension(value: unknown): value is number {
  return (
    Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_TERMINAL_DIMENSION
  )
}

export function decodeTerminalOpenInput(value: unknown): TerminalOpenInput | null {
  if (!isRecord(value)) return null
  const { projectId, terminalId, cols, rows } = value
  if (!isProjectId(projectId) || !isDimension(cols) || !isDimension(rows)) return null
  if (terminalId === undefined) return { projectId, cols, rows }
  return isTerminalId(terminalId) ? { projectId, terminalId, cols, rows } : null
}

export function decodeTerminalWriteInput(value: unknown): TerminalWriteInput | null {
  if (!isRecord(value)) return null
  const { terminalId, data } = value
  if (!isTerminalId(terminalId) || typeof data !== 'string') return null
  return data.length <= MAX_TERMINAL_WRITE_LENGTH ? { terminalId, data } : null
}

export function decodeTerminalResizeInput(value: unknown): TerminalResizeInput | null {
  if (!isRecord(value)) return null
  const { terminalId, cols, rows } = value
  return isTerminalId(terminalId) && isDimension(cols) && isDimension(rows)
    ? { terminalId, cols, rows }
    : null
}

export function decodeTerminalCloseInput(value: unknown): TerminalCloseInput | null {
  if (!isRecord(value) || !isTerminalId(value.terminalId)) return null
  return { terminalId: value.terminalId }
}

export function decodeTerminalListInput(value: unknown): TerminalListInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  return { projectId: value.projectId }
}

export function decodeSetupTerminalOpenInput(value: unknown): SetupTerminalOpenInput | null {
  if (!isRecord(value)) return null
  const { provider, action, cols, rows } = value
  if (!(SERVER_PROVIDER_KINDS as readonly unknown[]).includes(provider)) return null
  if (!(SETUP_TERMINAL_ACTIONS as readonly unknown[]).includes(action)) return null
  if (!isDimension(cols) || !isDimension(rows)) return null
  return {
    provider: provider as ServerProviderKind,
    action: action as SetupTerminalAction,
    cols,
    rows
  }
}

export function decodeAgentTerminalOpenInput(value: unknown): AgentTerminalOpenInput | null {
  if (!isRecord(value)) return null
  const { projectId, cols, rows } = value
  if (!isProjectId(projectId) || !isDimension(cols) || !isDimension(rows)) return null
  return { projectId, cols, rows }
}
