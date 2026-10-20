/**
 * A project's environment: its `.env*` files (viewed and edited), and the
 * app overrides and secrets dbrowser injects into the project's spawns.
 * Every action names a project; the folder is resolved here, never taken
 * from the renderer.
 *
 * Spawns get `spawnEnv`: the overrides, then the secrets (a secret wins over
 * an override with the same key), applied by the terminal service over
 * everything else, so terminals and dev servers both get them. It is read at
 * each spawn: running processes keep the environment they started with.
 * The `.env*` files are never injected: Vite loads them itself, and it never
 * overwrites a variable already in its environment, so an override or a
 * secret wins over the same key in a `.env*` file.
 *
 * Snapshots carry secret keys only; a value leaves main only through an
 * explicit `revealSecret`. Errors never quote values.
 */
import {
  isEnvFileName,
  isEnvKey,
  MAX_ENV_FILE_ENTRIES,
  type ProjectEnvEntry,
  type ProjectEnvFile,
  type ProjectEnvProjectInput,
  type ProjectEnvSnapshot,
  type ProjectSecretKeyInput,
  type SetProjectEnvFileValueInput,
  type SetProjectEnvOverridesInput,
  type SetProjectSecretInput
} from '@shared/contracts/projectEnv'
import type { RunCommand } from '../providers/runCommand'
import {
  envFileEntries,
  normalizeEnvLineBreaks,
  parseEnvFile,
  serializeEnvFile,
  setEnvFileValue
} from './envFile'
import { checkGitIgnored, listEnvFileNames, readEnvFile, updateEnvFile } from './envFiles'
import type { ProjectEnvStore } from './projectEnvStore'

export interface ProjectEnvServiceOptions {
  /** The project's folder, or `null` for an unknown project. */
  readonly resolveProject: (projectId: string) => Promise<{ readonly workspaceRoot: string } | null>
  readonly store: ProjectEnvStore
  /** Runs `git check-ignore`. */
  readonly runCommand: RunCommand
  /** The environment `git` runs with; defaults to `process.env` at call time. */
  readonly gitEnv?: () => NodeJS.ProcessEnv
  /** Settles once PATH is repaired from the login shell; git waits for it. */
  readonly ready?: Promise<unknown>
  /** Reports a spawn that goes without overrides and secrets; defaults to `console.warn`. */
  readonly warn?: (...args: unknown[]) => void
}

export interface ProjectEnvService {
  get(input: ProjectEnvProjectInput): Promise<ProjectEnvSnapshot>
  /** Sets (or with `null`, removes) one key in one `.env*` file, rewriting only its line. */
  setFileValue(input: SetProjectEnvFileValueInput): Promise<ProjectEnvSnapshot>
  setOverrides(input: SetProjectEnvOverridesInput): Promise<ProjectEnvSnapshot>
  /** Rejects when the OS offers no encryption: never stored as plain text. */
  setSecret(input: SetProjectSecretInput): Promise<ProjectEnvSnapshot>
  deleteSecret(input: ProjectSecretKeyInput): Promise<ProjectEnvSnapshot>
  /** The secret's value, or `null` when the project has no such secret. */
  revealSecret(input: ProjectSecretKeyInput): Promise<string | null>
  /**
   * What dbrowser adds to the project's spawns: overrides, then secrets.
   * When either cannot be read (a damaged file, a key the OS no longer
   * decrypts), it is empty with a warning, so the project still runs.
   */
  spawnEnv(projectId: string): Promise<Record<string, string>>
  /** Deletes a removed project's overrides and secrets. */
  removeProject(projectId: string): Promise<void>
}

/** Keys that usually hold credentials; a file with one deserves to be ignored by git. */
const SECRET_LOOKING_KEY =
  /SECRET|TOKEN|PASSW(?:OR)?D|PRIVATE|CREDENTIAL|API_?KEY|ACCESS_?KEY|AUTH/i

function toRecord(entries: readonly ProjectEnvEntry[]): Record<string, string> {
  return Object.fromEntries(entries.map((entry) => [entry.key, entry.value]))
}

export function createProjectEnvService(options: ProjectEnvServiceOptions): ProjectEnvService {
  const { store } = options
  const warn = options.warn ?? ((...args: unknown[]) => console.warn(...args))
  const gitDeps = {
    runCommand: options.runCommand,
    env: options.gitEnv ?? (() => process.env),
    ready: options.ready ?? Promise.resolve()
  }
  /** File edits run one at a time, so two edits never read the same old text. */
  let fileQueue: Promise<unknown> = Promise.resolve()

  async function requireRoot(projectId: string): Promise<string> {
    const project = await options.resolveProject(projectId)
    if (!project) throw new Error('Project not found')
    return project.workspaceRoot
  }

  async function readFiles(root: string): Promise<ProjectEnvFile[]> {
    const names = await listEnvFileNames(root)
    const ignored = await checkGitIgnored(root, names, gitDeps)
    return Promise.all(
      names.map(async (name): Promise<ProjectEnvFile> => {
        // A file too large, or replaced by a link since the listing, is shown without contents.
        const raw = await readEnvFile(root, name).catch(() => null)
        const entries =
          raw === null ? [] : envFileEntries(parseEnvFile(raw)).slice(0, MAX_ENV_FILE_ENTRIES)
        return {
          name,
          entries,
          raw,
          gitIgnored: ignored.get(name) ?? null,
          likelySecret:
            name.endsWith('.local') || entries.some((entry) => SECRET_LOOKING_KEY.test(entry.key))
        }
      })
    )
  }

  async function snapshot(projectId: string): Promise<ProjectEnvSnapshot> {
    const root = await requireRoot(projectId)
    const [files, overrides, secrets] = await Promise.all([
      readFiles(root),
      store.readOverrides(projectId),
      store.readSecrets(projectId)
    ])
    return {
      projectId,
      files,
      overrides,
      secrets: secrets.map(({ key }) => ({ key })),
      secretsAvailable: store.secretsAvailable()
    }
  }

  function editFile(root: string, input: SetProjectEnvFileValueInput): Promise<void> {
    const { name, key, value } = input
    const run = (): Promise<void> =>
      updateEnvFile(root, name, (current) => {
        if (current === null && value === null) return null
        const next = serializeEnvFile(setEnvFileValue(parseEnvFile(current ?? ''), key, value))
        // The new text must mean exactly the edit, read back the way Vite reads it
        // (which turns carriage returns into line feeds).
        const expected = value === null ? null : normalizeEnvLineBreaks(value)
        const effective = envFileEntries(parseEnvFile(next)).find((entry) => entry.key === key)
        if ((effective?.value ?? null) !== expected) {
          throw new Error('The edit could not be written without changing other values.')
        }
        return next
      })
    const result = fileQueue.then(run, run)
    fileQueue = result.catch(() => undefined)
    return result
  }

  return {
    get: ({ projectId }) => snapshot(projectId),

    async setFileValue(input) {
      // The IPC decoder checked these already; checked again since paths come from them.
      if (!isEnvFileName(input.name)) throw new TypeError('Invalid env file name')
      if (!isEnvKey(input.key)) throw new TypeError('Invalid variable name')
      await editFile(await requireRoot(input.projectId), input)
      return snapshot(input.projectId)
    },

    async setOverrides({ projectId, entries }) {
      await requireRoot(projectId)
      await store.writeOverrides(projectId, entries)
      return snapshot(projectId)
    },

    async setSecret({ projectId, key, value }) {
      await requireRoot(projectId)
      await store.setSecret(projectId, key, value)
      return snapshot(projectId)
    },

    async deleteSecret({ projectId, key }) {
      await requireRoot(projectId)
      await store.deleteSecret(projectId, key)
      return snapshot(projectId)
    },

    async revealSecret({ projectId, key }) {
      await requireRoot(projectId)
      const secrets = await store.readSecrets(projectId)
      return secrets.find((entry) => entry.key === key)?.value ?? null
    },

    async spawnEnv(projectId) {
      try {
        const [overrides, secrets] = await Promise.all([
          store.readOverrides(projectId),
          store.readSecrets(projectId)
        ])
        return { ...toRecord(overrides), ...toRecord(secrets) }
      } catch {
        // Neither half alone: an override could then stand in for the secret
        // meant to win over it. The cause stays out: it may quote a value.
        warn(
          `Starting project ${projectId} without its environment overrides and secrets: they could not be read.`
        )
        return {}
      }
    },

    removeProject: (projectId) => store.removeProject(projectId)
  }
}
