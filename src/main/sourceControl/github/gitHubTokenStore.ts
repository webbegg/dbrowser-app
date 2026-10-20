/**
 * The GitHub token saved in Settings, encrypted with Electron `safeStorage`
 * (the OS keychain / DPAPI / libsecret) in its own file in `userData`. Never
 * written as plain text: when the OS offers no encryption — or Linux falls
 * back to its plain-text `basic_text` backend — saving is refused.
 *
 * `safeStorage` and the file system are injected so the store is testable
 * without Electron.
 */
import * as nodeFs from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

export const GITHUB_TOKEN_FILE_NAME = 'github-token.enc'

/** The slice of Electron's `safeStorage` the store uses. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
  /** Linux only: which secret store backs the encryption. */
  getSelectedStorageBackend?(): string
}

export interface TokenFileSystem {
  readFile(path: string): Promise<Buffer>
  writeFile(path: string, data: Buffer, options: { mode: number }): Promise<void>
  rename(from: string, to: string): Promise<void>
  mkdir(path: string, options: { recursive: true }): Promise<unknown>
  rm(path: string, options: { force: true }): Promise<void>
}

export class TokenEncryptionUnavailableError extends Error {
  readonly code = 'ENCRYPTION_UNAVAILABLE'
  constructor() {
    super(
      'This system offers no encryption for saved secrets, so the token was not saved. ' +
        'Set GH_TOKEN, or install the GitHub CLI and run `gh auth login`, instead.'
    )
    this.name = 'TokenEncryptionUnavailableError'
  }
}

export interface GitHubTokenStore {
  /** Whether a token can be saved here. */
  encryptionAvailable(): boolean
  /** The saved token, or null when none is saved or it cannot be decrypted. */
  read(): Promise<string | null>
  /** Encrypts and saves a token; rejects with `TokenEncryptionUnavailableError` without encryption. */
  write(token: string): Promise<void>
  /** Removes the saved token. */
  clear(): Promise<void>
}

export function createGitHubTokenStore(options: {
  readonly directory: string
  readonly safeStorage: SafeStorageLike
  readonly fs?: TokenFileSystem
  readonly platform?: NodeJS.Platform
}): GitHubTokenStore {
  const fs: TokenFileSystem = options.fs ?? nodeFs
  const platform = options.platform ?? process.platform
  const filePath = join(options.directory, GITHUB_TOKEN_FILE_NAME)
  // The decrypted token, once read: decrypting can ask the keychain each time.
  let cached: { token: string | null } | null = null
  let queue: Promise<unknown> = Promise.resolve()

  const encryptionAvailable = (): boolean => {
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

  const readFromDisk = async (): Promise<string | null> => {
    let encrypted: Buffer
    try {
      encrypted = await fs.readFile(filePath)
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return null
      throw cause
    }
    try {
      const token = options.safeStorage.decryptString(encrypted).trim()
      return token.length > 0 ? token : null
    } catch (cause) {
      // Another machine's or another user's keychain wrote it; it cannot be used here.
      console.warn('Could not decrypt the saved GitHub token; ignoring it.', cause)
      return null
    }
  }

  return {
    encryptionAvailable,
    read: () =>
      serialize(async () => {
        if (cached === null) cached = { token: await readFromDisk() }
        return cached.token
      }),
    write: (token) =>
      serialize(async () => {
        if (!encryptionAvailable()) throw new TokenEncryptionUnavailableError()
        const encrypted = options.safeStorage.encryptString(token)
        await fs.mkdir(options.directory, { recursive: true })
        const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
        try {
          await fs.writeFile(tempPath, encrypted, { mode: 0o600 })
          await fs.rename(tempPath, filePath)
        } catch (cause) {
          await fs.rm(tempPath, { force: true }).catch(() => undefined)
          throw cause
        }
        cached = { token }
      }),
    clear: () =>
      serialize(async () => {
        await fs.rm(filePath, { force: true })
        cached = { token: null }
      })
  }
}
