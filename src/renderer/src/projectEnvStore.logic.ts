/**
 * Pure helpers behind `projectEnvStore` and the Environment section: input
 * validation (the same rules as the contract decoders), the overrides
 * draft and whether it differs from what is saved, the git warning on a
 * `.env*` file, and when to suggest restarting the dev server. No React, no
 * bridge, so each rule is unit-tested. Messages never quote a value.
 */
import {
  envEntriesLength,
  isEnvKey,
  isEnvValue,
  MAX_ENV_ENTRIES,
  MAX_ENV_KEY_LENGTH,
  MAX_ENV_TOTAL_LENGTH,
  MAX_ENV_VALUE_LENGTH,
  type ProjectEnvEntry,
  type ProjectEnvFile,
  type ProjectEnvSnapshot
} from '@shared/contracts/projectEnv'

/** What the renderer keeps per project. Secret values are never part of it. */
export interface ProjectEnvState {
  /** `null` until the first snapshot answered. */
  readonly snapshot: ProjectEnvSnapshot | null
  /** Why the last read failed, until a read succeeds. */
  readonly loadError: string | null
  /** Actions in flight, by `envActionKey`. */
  readonly pending: readonly string[]
  /** The last failure of each action, by `envActionKey`, until it is retried. */
  readonly errors: Readonly<Record<string, string>>
  /**
   * The dev server run during which overrides or secrets last changed, or
   * `null` when they did not change since the page loaded.
   */
  readonly changedDuringRun: number | null
}

export const EMPTY_PROJECT_ENV: ProjectEnvState = {
  snapshot: null,
  loadError: null,
  pending: [],
  errors: {},
  changedDuringRun: null
}

/** Names one action, for its pending and error state. */
export type EnvAction =
  | { readonly type: 'file'; readonly name: string; readonly key: string }
  | { readonly type: 'overrides' }
  | { readonly type: 'secret'; readonly key: string }

export function envActionKey(action: EnvAction): string {
  switch (action.type) {
    case 'file':
      return `file:${action.name}:${action.key}`
    case 'overrides':
      return 'overrides'
    case 'secret':
      return `secret:${action.key}`
  }
}

/** Why `key` cannot be written, or `null` when it can. `taken` lists keys already in use. */
export function envKeyError(key: string, taken: readonly string[] = []): string | null {
  if (key.length === 0) return 'Enter a name.'
  if (key.length > MAX_ENV_KEY_LENGTH) return `Use at most ${MAX_ENV_KEY_LENGTH} characters.`
  if (!isEnvKey(key)) {
    return 'Use letters, digits and underscores, not starting with a digit.'
  }
  if (taken.includes(key)) return 'This name is already used.'
  return null
}

/** Why `value` cannot be written, or `null` when it can. */
export function envValueError(value: string): string | null {
  if (value.length > MAX_ENV_VALUE_LENGTH) {
    return `Use at most ${MAX_ENV_VALUE_LENGTH.toLocaleString('en-US')} characters.`
  }
  // The contract's own rule decides the rest, so the two cannot drift apart.
  return isEnvValue(value) ? null : 'Values cannot contain a NUL character.'
}

/** One editable row of the overrides draft; `id` keeps React keys stable while a key is typed. */
export interface OverrideDraftRow {
  readonly id: string
  readonly key: string
  readonly value: string
}

export interface OverridesDraftCheck {
  /** Per row id: why its key or value cannot be saved. */
  readonly rows: Readonly<Record<string, { key?: string; value?: string }>>
  /** A problem with the whole list (too many entries, too long), or `null`. */
  readonly list: string | null
  readonly valid: boolean
}

export function overridesToDraft(
  entries: readonly ProjectEnvEntry[],
  createId: () => string
): OverrideDraftRow[] {
  return entries.map((entry) => ({ id: createId(), key: entry.key, value: entry.value }))
}

export function draftToOverrides(rows: readonly OverrideDraftRow[]): ProjectEnvEntry[] {
  return rows.map((row) => ({ key: row.key, value: row.value }))
}

/** Checks the draft with the rules `decodeSetProjectEnvOverridesInput` applies. */
export function checkOverridesDraft(rows: readonly OverrideDraftRow[]): OverridesDraftCheck {
  const problems: Record<string, { key?: string; value?: string }> = {}
  const seen: string[] = []
  for (const row of rows) {
    const key = envKeyError(row.key, seen)
    const value = envValueError(row.value)
    if (key || value) {
      problems[row.id] = { ...(key ? { key } : {}), ...(value ? { value } : {}) }
    }
    seen.push(row.key)
  }
  let list: string | null = null
  if (rows.length > MAX_ENV_ENTRIES) list = `Keep at most ${MAX_ENV_ENTRIES} overrides.`
  else if (envEntriesLength(draftToOverrides(rows)) > MAX_ENV_TOTAL_LENGTH) {
    list = 'The overrides are too long in total.'
  }
  return { rows: problems, list, valid: list === null && Object.keys(problems).length === 0 }
}

/** Whether the draft differs from the saved overrides (order included: it is kept). */
export function isOverridesDraftDirty(
  rows: readonly OverrideDraftRow[],
  saved: readonly ProjectEnvEntry[]
): boolean {
  if (rows.length !== saved.length) return true
  return rows.some(
    (row, index) => row.key !== saved[index]?.key || row.value !== saved[index]?.value
  )
}

/**
 * The git notice on a `.env*` file: `not-ignored` (a warning) when it likely
 * holds secrets and git would commit it, `unknown` (neutral) when git could
 * not tell, `null` otherwise.
 */
export function envFileGitNotice(file: ProjectEnvFile): 'not-ignored' | 'unknown' | null {
  if (file.gitIgnored === null) return 'unknown'
  if (file.likelySecret && !file.gitIgnored) return 'not-ignored'
  return null
}

/** Whether a variable read from a file can be edited here: dbrowser writes POSIX names only. */
export function isEditableFileKey(key: string): boolean {
  return isEnvKey(key)
}

/**
 * Whether to suggest restarting the dev server: overrides or secrets
 * changed while its current run was active. A run started after the change
 * already has it.
 */
export function shouldSuggestRestart(input: {
  readonly devServerActive: boolean
  readonly devServerRun: number
  readonly changedDuringRun: number | null
}): boolean {
  return input.devServerActive && input.changedDuringRun === input.devServerRun
}
