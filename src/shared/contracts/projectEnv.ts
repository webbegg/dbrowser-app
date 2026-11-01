/**
 * A project's environment variables between the renderer and the main
 * process. Three sources:
 *
 * - The project's own `.env*` files (in its root folder only), which the
 *   renderer views and edits key by key. dbrowser never injects them: Vite
 *   loads them itself, with its own mode precedence.
 * - App overrides: plain key/value pairs dbrowser keeps for the project in
 *   `userData` and injects into every terminal and dev server it spawns.
 * - Secrets: key/value pairs encrypted with the OS keychain (`safeStorage`)
 *   in `userData`, injected like overrides (a secret wins over an override
 *   with the same key). The renderer only ever gets their keys; a value
 *   crosses IPC only through an explicit `revealProjectSecret`.
 * - Global secrets: secrets kept the same way, in Settings, that every
 *   project inherits. Lowest priority: a project override or secret with the
 *   same key wins. Their keys only cross IPC; a value only through
 *   `revealGlobalSecret`.
 *
 * The renderer names a project and, for a file, its bare name; main resolves
 * every path. Every input from the renderer goes through the decoders below,
 * which return `null` for malformed input and fresh objects with only the
 * known fields otherwise.
 */

export interface ProjectEnvEntry {
  readonly key: string
  readonly value: string
}

export interface ProjectEnvFile {
  /** The bare file name (`.env`, `.env.local`, `.env.development`, ...). */
  readonly name: string
  /** The variables Vite reads from it, in file order; a repeated key shows its last value. */
  readonly entries: readonly ProjectEnvEntry[]
  /** The file's text, or `null` when it is too large or could not be read. */
  readonly raw: string | null
  /** Whether git ignores it; `null` when unknown (no git, not a repository). */
  readonly gitIgnored: boolean | null
  /**
   * Whether it typically holds secrets: a `*.local` file, or one with a key
   * that looks secret (`TOKEN`, `SECRET`, `PASSWORD`, `API_KEY`, ...). Such a
   * file that git does not ignore deserves a warning.
   */
  readonly likelySecret: boolean
}

/** A stored secret, project or global: its key only, never its value. */
export interface EnvSecretKey {
  readonly key: string
}

/** A project's stored secret. */
export type ProjectEnvSecret = EnvSecretKey

/** A global secret a project inherits: its key only, never its value. */
export interface InheritedEnvKey {
  readonly key: string
  /** Whether the project defines the same key, as an override or a secret, which wins. */
  readonly overridden: boolean
}

/** What `getProjectEnv` (and every env action) answers. */
export interface ProjectEnvSnapshot {
  readonly projectId: string
  readonly files: readonly ProjectEnvFile[]
  readonly overrides: readonly ProjectEnvEntry[]
  readonly secrets: readonly ProjectEnvSecret[]
  /** Whether the OS offers encryption; without it secrets cannot be saved. */
  readonly secretsAvailable: boolean
  /** The global secrets the project's spawns inherit, in the order Settings lists them. */
  readonly inheritedKeys: readonly InheritedEnvKey[]
}

/** What `getGlobalEnv` (and every global secret action) answers. */
export interface GlobalEnvSnapshot {
  readonly secrets: readonly EnvSecretKey[]
  /** Whether the OS offers encryption; without it secrets cannot be saved. */
  readonly secretsAvailable: boolean
}

export interface ProjectEnvProjectInput {
  readonly projectId: string
}

/**
 * Sets one key in one `.env*` file (creating the file when needed), or
 * removes every line of that key when `value` is `null`. Only that key's
 * line changes; comments, order, quoting and other lines are kept.
 */
export interface SetProjectEnvFileValueInput {
  readonly projectId: string
  readonly name: string
  readonly key: string
  readonly value: string | null
}

/** Replaces the project's overrides with `entries` (unique keys). */
export interface SetProjectEnvOverridesInput {
  readonly projectId: string
  readonly entries: readonly ProjectEnvEntry[]
}

export interface SetProjectSecretInput {
  readonly projectId: string
  readonly key: string
  readonly value: string
}

/** Names one secret (delete, reveal). */
export interface ProjectSecretKeyInput {
  readonly projectId: string
  readonly key: string
}

export interface SetGlobalSecretInput {
  readonly key: string
  readonly value: string
}

/** Names one global secret (delete, reveal). */
export interface GlobalSecretKeyInput {
  readonly key: string
}

/** Longest accepted project id (matches the other project inputs). */
export const MAX_PROJECT_ENV_PROJECT_ID_LENGTH = 200
/** Longest variable name dbrowser writes. */
export const MAX_ENV_KEY_LENGTH = 128
/** Longest variable name read back from a `.env*` file (dotenv allows `.` and `-`). */
export const MAX_ENV_FILE_KEY_LENGTH = 256
/** Longest value. */
export const MAX_ENV_VALUE_LENGTH = 16 * 1024
/** Most overrides, and most secrets, per project. */
export const MAX_ENV_ENTRIES = 100
/** Most characters of all overrides (keys and values), and of all secrets, per project. */
export const MAX_ENV_TOTAL_LENGTH = 128 * 1024
/** Most variables shown per `.env*` file. */
export const MAX_ENV_FILE_ENTRIES = 2000
/** Longest `.env*` file name. */
export const MAX_ENV_FILE_NAME_LENGTH = 100
/** Most `.env*` files listed per project. */
export const MAX_ENV_FILES = 50
/** Largest `.env*` file shown or edited. */
export const MAX_ENV_FILE_BYTES = 256 * 1024

/** A POSIX-style variable name: what shells and `process.env` handle everywhere. */
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
/** `.env` with optional dot-separated suffixes; no separators, so never a path. */
const ENV_FILE_NAME_PATTERN = /^\.env(?:\.[A-Za-z0-9_-]+)*$/

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isProjectId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_PROJECT_ENV_PROJECT_ID_LENGTH
  )
}

/** A variable name dbrowser accepts for overrides, secrets and file edits. */
export function isEnvKey(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length <= MAX_ENV_KEY_LENGTH && ENV_KEY_PATTERN.test(value)
  )
}

/** A value dbrowser accepts: bounded and without NUL, which no environment can hold. */
export function isEnvValue(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_ENV_VALUE_LENGTH && !value.includes('\0')
}

/** A bare `.env*` file name (`.env`, `.env.local`, `.env.production.local`, ...). */
export function isEnvFileName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_ENV_FILE_NAME_LENGTH &&
    ENV_FILE_NAME_PATTERN.test(value)
  )
}

const OVERRIDE_LIMITS = { isKey: isEnvKey, isValue: isEnvValue, maxEntries: MAX_ENV_ENTRIES }

/** File variables are what the user wrote: dotenv names, and values as long as the file. */
const FILE_ENTRY_LIMITS = {
  isKey: (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= MAX_ENV_FILE_KEY_LENGTH,
  isValue: (value: unknown): value is string =>
    typeof value === 'string' && value.length <= MAX_ENV_FILE_BYTES,
  maxEntries: MAX_ENV_FILE_ENTRIES
}

function decodeEntries(
  value: unknown,
  limits: {
    readonly isKey: (key: unknown) => key is string
    readonly isValue: (value: unknown) => value is string
    readonly maxEntries: number
  }
): ProjectEnvEntry[] | null {
  if (!Array.isArray(value) || value.length > limits.maxEntries) return null
  const entries: ProjectEnvEntry[] = []
  for (const item of value) {
    if (!isRecord(item) || !limits.isKey(item.key) || !limits.isValue(item.value)) return null
    entries.push({ key: item.key, value: item.value })
  }
  return entries
}

export function decodeProjectEnvProjectInput(value: unknown): ProjectEnvProjectInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  return { projectId: value.projectId }
}

export function decodeSetProjectEnvFileValueInput(
  value: unknown
): SetProjectEnvFileValueInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  if (!isEnvFileName(value.name) || !isEnvKey(value.key)) return null
  if (value.value !== null && !isEnvValue(value.value)) return null
  return { projectId: value.projectId, name: value.name, key: value.key, value: value.value }
}

/** Rejects more than `MAX_ENV_ENTRIES` entries, repeated keys, and more than `MAX_ENV_TOTAL_LENGTH`. */
export function decodeSetProjectEnvOverridesInput(
  value: unknown
): SetProjectEnvOverridesInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  const entries = decodeEntries(value.entries, OVERRIDE_LIMITS)
  if (!entries) return null
  if (new Set(entries.map((entry) => entry.key)).size !== entries.length) return null
  if (envEntriesLength(entries) > MAX_ENV_TOTAL_LENGTH) return null
  return { projectId: value.projectId, entries }
}

export function decodeSetProjectSecretInput(value: unknown): SetProjectSecretInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  if (!isEnvKey(value.key) || !isEnvValue(value.value)) return null
  return { projectId: value.projectId, key: value.key, value: value.value }
}

export function decodeProjectSecretKeyInput(value: unknown): ProjectSecretKeyInput | null {
  if (!isRecord(value) || !isProjectId(value.projectId) || !isEnvKey(value.key)) return null
  return { projectId: value.projectId, key: value.key }
}

export function decodeSetGlobalSecretInput(value: unknown): SetGlobalSecretInput | null {
  if (!isRecord(value) || !isEnvKey(value.key) || !isEnvValue(value.value)) return null
  return { key: value.key, value: value.value }
}

export function decodeGlobalSecretKeyInput(value: unknown): GlobalSecretKeyInput | null {
  if (!isRecord(value) || !isEnvKey(value.key)) return null
  return { key: value.key }
}

/**
 * At most `MAX_ENV_ENTRIES` items, each with a valid `key`, copied by
 * `decodeItem` (which keeps only the known fields); `null` when any is invalid.
 */
function decodeKeyed<T>(
  value: unknown,
  decodeItem: (key: string, item: UnknownRecord) => T | null
): T[] | null {
  if (!Array.isArray(value) || value.length > MAX_ENV_ENTRIES) return null
  const decoded: T[] = []
  for (const item of value) {
    if (!isRecord(item) || !isEnvKey(item.key)) return null
    const copy = decodeItem(item.key, item)
    if (copy === null) return null
    decoded.push(copy)
  }
  return decoded
}

function decodeSecretKeys(value: unknown): EnvSecretKey[] | null {
  return decodeKeyed(value, (key) => ({ key }))
}

function decodeInheritedKeys(value: unknown): InheritedEnvKey[] | null {
  return decodeKeyed(value, (key, { overridden }) =>
    typeof overridden === 'boolean' ? { key, overridden } : null
  )
}

function decodeEnvFile(value: unknown): ProjectEnvFile | null {
  if (!isRecord(value) || !isEnvFileName(value.name)) return null
  const entries = decodeEntries(value.entries, FILE_ENTRY_LIMITS)
  if (!entries) return null
  const { raw, gitIgnored, likelySecret } = value
  if (raw !== null && (typeof raw !== 'string' || raw.length > MAX_ENV_FILE_BYTES)) return null
  if (gitIgnored !== null && typeof gitIgnored !== 'boolean') return null
  if (typeof likelySecret !== 'boolean') return null
  return { name: value.name, entries, raw, gitIgnored, likelySecret }
}

/** For the renderer: checks what main answered, keeping only the known fields. */
export function decodeProjectEnvSnapshot(value: unknown): ProjectEnvSnapshot | null {
  if (!isRecord(value) || !isProjectId(value.projectId)) return null
  if (typeof value.secretsAvailable !== 'boolean') return null
  if (!Array.isArray(value.files) || value.files.length > MAX_ENV_FILES) return null
  const files: ProjectEnvFile[] = []
  for (const item of value.files) {
    const file = decodeEnvFile(item)
    if (!file) return null
    files.push(file)
  }
  const overrides = decodeEntries(value.overrides, OVERRIDE_LIMITS)
  if (!overrides) return null
  const secrets = decodeSecretKeys(value.secrets)
  if (!secrets) return null
  const inheritedKeys = decodeInheritedKeys(value.inheritedKeys)
  if (!inheritedKeys) return null
  return {
    projectId: value.projectId,
    files,
    overrides,
    secrets,
    secretsAvailable: value.secretsAvailable,
    inheritedKeys
  }
}

/** For the renderer: checks what main answered, keeping only keys, never a value. */
export function decodeGlobalEnvSnapshot(value: unknown): GlobalEnvSnapshot | null {
  if (!isRecord(value) || typeof value.secretsAvailable !== 'boolean') return null
  const secrets = decodeSecretKeys(value.secrets)
  if (!secrets) return null
  return { secrets, secretsAvailable: value.secretsAvailable }
}

/** The characters of every key and value, the measure `MAX_ENV_TOTAL_LENGTH` bounds. */
export function envEntriesLength(entries: readonly ProjectEnvEntry[]): number {
  return entries.reduce((total, entry) => total + entry.key.length + entry.value.length, 0)
}
