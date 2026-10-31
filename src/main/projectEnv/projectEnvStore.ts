/**
 * What dbrowser keeps per project for its spawns, in `<userData>/project-env/`:
 *
 * - `<id>.overrides.json`: the app overrides, plain JSON (they are settings,
 *   not secrets: the renderer shows them).
 * - `<id>.secrets.enc`: the secrets, one JSON document encrypted as a whole
 *   with Electron `safeStorage` (the OS keychain / DPAPI / libsecret). Never
 *   written as plain text: when the OS offers no encryption — or Linux falls
 *   back to its plain-text `basic_text` backend — storing is refused.
 *
 * `<id>` is a hash of the project id, so a file name never depends on what
 * an id contains. One pair of files per project keeps a write from
 * rewriting other projects' data and makes removing a project two deletes.
 * Writes are atomic (temporary file, then rename) and serialized; files are
 * readable by the user only. Decrypted secrets stay cached in memory, since
 * decrypting may ask the keychain each time.
 *
 * Global secrets (every project inherits them) are one more instance of
 * this store in `<userData>/global-env/`, holding a single fixed entry: the
 * same encryption, atomic writes, key rules and limits.
 */
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  MAX_ENV_ENTRIES,
  MAX_ENV_TOTAL_LENGTH,
  envEntriesLength,
  isEnvKey,
  isEnvValue,
  type ProjectEnvEntry
} from '@shared/contracts/projectEnv'
import type { SafeStorageLike } from '../sourceControl/github/gitHubTokenStore'

export const PROJECT_ENV_DIRECTORY_NAME = 'project-env'
export const GLOBAL_ENV_DIRECTORY_NAME = 'global-env'
/** The global store's single entry. */
const GLOBAL_ENTRY_ID = 'global'

const NO_ENCRYPTION =
  'This system offers no encryption for saved secrets, so the secret was not saved.'

/** What the store's messages call the secrets it keeps. */
const SCOPE_TEXT = {
  project: {
    encryptionUnavailable: `${NO_ENCRYPTION} Set it as an override instead, or export it in your shell profile.`,
    tooMany: `A project keeps at most ${MAX_ENV_ENTRIES} secrets.`,
    tooLong: "The project's secrets are too long.",
    undecryptable: 'Could not decrypt the saved project secrets; ignoring them.'
  },
  global: {
    // Global secrets have no overrides to fall back on.
    encryptionUnavailable: `${NO_ENCRYPTION} Export it in your shell profile instead.`,
    tooMany: `dbrowser keeps at most ${MAX_ENV_ENTRIES} global secrets.`,
    tooLong: 'The global secrets are too long.',
    undecryptable: 'Could not decrypt the saved global secrets; ignoring them.'
  }
} as const

export class SecretEncryptionUnavailableError extends Error {
  readonly code = 'ENCRYPTION_UNAVAILABLE'
  constructor(message: string) {
    super(message)
    this.name = 'SecretEncryptionUnavailableError'
  }
}

export interface ProjectEnvStore {
  /** Whether secrets can be stored here. */
  secretsAvailable(): boolean
  /** The project's overrides in the order they were saved; none for an unknown project. */
  readOverrides(projectId: string): Promise<ProjectEnvEntry[]>
  /** Replaces the project's overrides (the caller validated them). */
  writeOverrides(projectId: string, entries: readonly ProjectEnvEntry[]): Promise<void>
  /**
   * The project's decrypted secrets, for main only (spawns, an explicit
   * reveal). None when nothing is stored or it cannot be decrypted here.
   */
  readSecrets(projectId: string): Promise<ProjectEnvEntry[]>
  /**
   * Adds or replaces one secret; rejects with `SecretEncryptionUnavailableError`
   * without encryption, and past `MAX_ENV_ENTRIES` or `MAX_ENV_TOTAL_LENGTH`.
   */
  setSecret(projectId: string, key: string, value: string): Promise<void>
  /** `false` when the project has no such secret. */
  deleteSecret(projectId: string, key: string): Promise<boolean>
  /** Deletes the project's overrides and secrets. */
  removeProject(projectId: string): Promise<void>
}

interface StoredDocument {
  readonly version: 1
  readonly entries: readonly ProjectEnvEntry[]
}

/** Entries of a stored document; anything malformed is dropped. */
function readEntries(document: unknown): ProjectEnvEntry[] {
  if (typeof document !== 'object' || document === null) return []
  const { entries } = document as { entries?: unknown }
  if (!Array.isArray(entries)) return []
  const valid: ProjectEnvEntry[] = []
  const seen = new Set<string>()
  for (const entry of entries.slice(0, MAX_ENV_ENTRIES)) {
    if (typeof entry !== 'object' || entry === null) continue
    const { key, value } = entry as { key?: unknown; value?: unknown }
    if (!isEnvKey(key) || !isEnvValue(value) || seen.has(key)) continue
    seen.add(key)
    valid.push({ key, value })
  }
  return valid
}

function isMissing(cause: unknown): boolean {
  return (cause as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
}

export interface ProjectEnvStoreOptions {
  /** `userData`; the store keeps its files in a folder there. */
  readonly directory: string
  readonly safeStorage: SafeStorageLike
  readonly platform?: NodeJS.Platform
  /** Reports secrets that cannot be decrypted; defaults to `console.warn`. */
  readonly warn?: (...args: unknown[]) => void
}

export function createProjectEnvStore(
  options: ProjectEnvStoreOptions & {
    /** The folder in `directory`; defaults to `project-env`. */
    readonly folderName?: string
    /** What messages call the secrets; defaults to `project`. */
    readonly scope?: keyof typeof SCOPE_TEXT
  }
): ProjectEnvStore {
  const platform = options.platform ?? process.platform
  const directory = join(options.directory, options.folderName ?? PROJECT_ENV_DIRECTORY_NAME)
  const messages = SCOPE_TEXT[options.scope ?? 'project']
  const warn = options.warn ?? ((...args: unknown[]) => console.warn(...args))
  const secretsCache = new Map<string, ProjectEnvEntry[]>()
  let queue: Promise<unknown> = Promise.resolve()

  const secretsAvailable = (): boolean => {
    if (!options.safeStorage.isEncryptionAvailable()) return false
    if (platform === 'linux') {
      return options.safeStorage.getSelectedStorageBackend?.() !== 'basic_text'
    }
    return true
  }

  const serialize = <T>(run: () => Promise<T>): Promise<T> => {
    const result = queue.then(run, run)
    queue = result.catch(() => undefined)
    return result
  }

  const fileBase = (projectId: string): string =>
    join(directory, createHash('sha256').update(projectId).digest('hex').slice(0, 32))
  const overridesPath = (projectId: string): string => `${fileBase(projectId)}.overrides.json`
  const secretsPath = (projectId: string): string => `${fileBase(projectId)}.secrets.enc`

  const writeAtomically = async (path: string, data: Buffer | string): Promise<void> => {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const tempPath = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    try {
      await writeFile(tempPath, data, { mode: 0o600, flag: 'wx' })
      await rename(tempPath, path)
    } catch (cause) {
      await rm(tempPath, { force: true }).catch(() => undefined)
      throw cause
    }
  }

  const loadOverrides = async (projectId: string): Promise<ProjectEnvEntry[]> => {
    let text: string
    try {
      text = await readFile(overridesPath(projectId), 'utf8')
    } catch (cause) {
      if (isMissing(cause)) return []
      throw cause
    }
    try {
      return readEntries(JSON.parse(text))
    } catch {
      console.warn('Ignored an unreadable project overrides file.')
      return []
    }
  }

  const loadSecrets = async (projectId: string): Promise<ProjectEnvEntry[]> => {
    const cached = secretsCache.get(projectId)
    if (cached) return cached
    let encrypted: Buffer
    try {
      encrypted = await readFile(secretsPath(projectId))
    } catch (cause) {
      if (isMissing(cause)) return []
      throw cause
    }
    let secrets: ProjectEnvEntry[] = []
    try {
      secrets = readEntries(JSON.parse(options.safeStorage.decryptString(encrypted)))
    } catch {
      // Another machine's or another user's keychain wrote it (or it is
      // damaged): it cannot be used here. The cause is not logged, since a
      // parse error could quote decrypted text.
      warn(messages.undecryptable)
    }
    secretsCache.set(projectId, secrets)
    return secrets
  }

  const saveSecrets = async (projectId: string, secrets: ProjectEnvEntry[]): Promise<void> => {
    if (secrets.length === 0) {
      await rm(secretsPath(projectId), { force: true })
    } else {
      const document: StoredDocument = { version: 1, entries: secrets }
      await writeAtomically(
        secretsPath(projectId),
        options.safeStorage.encryptString(JSON.stringify(document))
      )
    }
    secretsCache.set(projectId, secrets)
  }

  return {
    secretsAvailable,

    readOverrides: (projectId) => serialize(() => loadOverrides(projectId)),

    writeOverrides: (projectId, entries) =>
      serialize(async () => {
        if (entries.length === 0) {
          await rm(overridesPath(projectId), { force: true })
          return
        }
        const document: StoredDocument = { version: 1, entries: entries.map((e) => ({ ...e })) }
        await writeAtomically(overridesPath(projectId), `${JSON.stringify(document, null, 2)}\n`)
      }),

    readSecrets: (projectId) =>
      serialize(async () => {
        if (!secretsAvailable()) return []
        return [...(await loadSecrets(projectId))]
      }),

    setSecret: (projectId, key, value) =>
      serialize(async () => {
        if (!secretsAvailable()) {
          throw new SecretEncryptionUnavailableError(messages.encryptionUnavailable)
        }
        const current = await loadSecrets(projectId)
        const exists = current.some((entry) => entry.key === key)
        const next = exists
          ? current.map((entry) => (entry.key === key ? { key, value } : entry))
          : [...current, { key, value }]
        if (next.length > MAX_ENV_ENTRIES) {
          throw new Error(messages.tooMany)
        }
        if (envEntriesLength(next) > MAX_ENV_TOTAL_LENGTH) {
          throw new Error(messages.tooLong)
        }
        await saveSecrets(projectId, next)
      }),

    deleteSecret: (projectId, key) =>
      serialize(async () => {
        if (!secretsAvailable()) {
          throw new SecretEncryptionUnavailableError(messages.encryptionUnavailable)
        }
        const current = await loadSecrets(projectId)
        const next = current.filter((entry) => entry.key !== key)
        if (next.length === current.length) return false
        await saveSecrets(projectId, next)
        return true
      }),

    removeProject: (projectId) =>
      serialize(async () => {
        secretsCache.delete(projectId)
        await rm(overridesPath(projectId), { force: true })
        await rm(secretsPath(projectId), { force: true })
      })
  }
}

/** The secrets every project inherits: no overrides, no project id. */
export interface GlobalSecretsStore {
  secretsAvailable(): boolean
  /** The decrypted secrets, for main only; none when nothing is stored or it cannot be decrypted. */
  readSecrets(): Promise<ProjectEnvEntry[]>
  /** Same rules as `ProjectEnvStore.setSecret`. */
  setSecret(key: string, value: string): Promise<void>
  /** `false` when there is no such secret. */
  deleteSecret(key: string): Promise<boolean>
}

export function createGlobalSecretsStore(options: ProjectEnvStoreOptions): GlobalSecretsStore {
  const store = createProjectEnvStore({
    ...options,
    folderName: GLOBAL_ENV_DIRECTORY_NAME,
    scope: 'global'
  })
  return {
    secretsAvailable: () => store.secretsAvailable(),
    readSecrets: () => store.readSecrets(GLOBAL_ENTRY_ID),
    setSecret: (key, value) => store.setSecret(GLOBAL_ENTRY_ID, key, value),
    deleteSecret: (key) => store.deleteSecret(GLOBAL_ENTRY_ID, key)
  }
}
