/**
 * JSON settings store in the Electron `userData` directory.
 *
 * Reads tolerate a missing or corrupt file (defaults are used). Writes go to a
 * temporary file in the same directory and are renamed over `settings.json`,
 * so a crash mid-write never leaves a truncated file. Writes are serialized,
 * and keys this version does not know are preserved for other versions.
 *
 * The file system is injected so the store can be tested against a temp dir;
 * the store holds no Electron imports.
 */
import * as nodeFs from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

import {
  DEFAULT_CLIENT_SETTINGS,
  decodeClientSettings,
  type ClientSettings
} from '@shared/contracts/settings'

export interface SettingsFileSystem {
  readFile(path: string, encoding: 'utf8'): Promise<string>
  writeFile(path: string, data: string, encoding: 'utf8'): Promise<void>
  rename(from: string, to: string): Promise<void>
  mkdir(path: string, options: { recursive: true }): Promise<unknown>
  rm(path: string, options: { force: true }): Promise<void>
}

export interface SettingsStore {
  readonly filePath: string
  /** Reads the file once; later calls return the loaded settings. */
  load(): Promise<ClientSettings>
  /** The current settings (the defaults until `load` resolves). */
  get(): ClientSettings
  /** Merges the patch, writes it atomically, and resolves with the new settings. */
  update(patch: Partial<ClientSettings>): Promise<ClientSettings>
}

export const SETTINGS_FILE_NAME = 'settings.json'

type RawSettings = Record<string, unknown>

function isRecord(value: unknown): value is RawSettings {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function createSettingsStore(options: {
  readonly directory: string
  readonly fs?: SettingsFileSystem
}): SettingsStore {
  const fs = options.fs ?? nodeFs
  const filePath = join(options.directory, SETTINGS_FILE_NAME)
  let raw: RawSettings = {}
  let current: ClientSettings = DEFAULT_CLIENT_SETTINGS
  let loading: Promise<ClientSettings> | null = null
  // Every write chains on the previous one so concurrent updates apply in order.
  let writeQueue: Promise<unknown> = Promise.resolve()

  const readFromDisk = async (): Promise<ClientSettings> => {
    try {
      const parsed: unknown = JSON.parse(await fs.readFile(filePath, 'utf8'))
      raw = isRecord(parsed) ? parsed : {}
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException | undefined)?.code
      if (code !== 'ENOENT') {
        console.warn('Could not read the settings file; using defaults.', cause)
      }
      raw = {}
    }
    current = decodeClientSettings(raw)
    return current
  }

  const load = (): Promise<ClientSettings> => {
    loading ??= readFromDisk()
    return loading
  }

  const writeAtomically = async (next: RawSettings): Promise<void> => {
    await fs.mkdir(options.directory, { recursive: true })
    const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    try {
      await fs.writeFile(tempPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
      await fs.rename(tempPath, filePath)
    } catch (cause) {
      await fs.rm(tempPath, { force: true }).catch(() => undefined)
      throw cause
    }
  }

  const update = (patch: Partial<ClientSettings>): Promise<ClientSettings> => {
    const run = async (): Promise<ClientSettings> => {
      await load()
      const nextRaw: RawSettings = { ...raw, ...current, ...patch }
      const next = decodeClientSettings(nextRaw)
      await writeAtomically({ ...nextRaw, ...next })
      raw = { ...nextRaw, ...next }
      current = next
      return current
    }
    const result = writeQueue.then(run, run)
    writeQueue = result.catch(() => undefined)
    return result
  }

  return {
    filePath,
    load,
    get: () => current,
    update
  }
}
