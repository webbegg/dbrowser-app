/**
 * Persistent per-project trust decisions: the user allowed dbrowser to run
 * the project's install and dev commands. Keyed by the project folder's
 * realpath, in a JSON file in userData. Fails closed: a missing, unreadable
 * or malformed file trusts nothing.
 */
import * as nodeFs from 'node:fs/promises'
import { dirname } from 'node:path'

export interface TrustFs {
  readFile(p: string): Promise<string>
  writeFile(p: string, d: string): Promise<void>
  rename(a: string, b: string): Promise<void>
  mkdir(p: string): Promise<void>
}

export interface TrustStore {
  isTrusted(realDir: string): Promise<boolean>
  trust(realDir: string): Promise<void>
}

export const TRUST_FILE_NAME = 'dev-server-trust.json'

export const nodeTrustFs: TrustFs = {
  readFile: (path) => nodeFs.readFile(path, 'utf8'),
  writeFile: (path, data) => nodeFs.writeFile(path, data, 'utf8'),
  rename: (from, to) => nodeFs.rename(from, to),
  mkdir: async (path) => {
    await nodeFs.mkdir(path, { recursive: true })
  }
}

interface TrustFile {
  version: 1
  projects: Record<string, { trustedAt: string }>
}

function emptyFile(): TrustFile {
  return { version: 1, projects: {} }
}

/** Missing, unreadable, corrupt or malformed content all mean "nothing trusted". */
async function readTrustFile(filePath: string, fs: TrustFs): Promise<TrustFile> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await fs.readFile(filePath))
  } catch {
    return emptyFile()
  }
  if (typeof parsed !== 'object' || parsed === null) return emptyFile()
  const projects = (parsed as { projects?: unknown }).projects
  if (typeof projects !== 'object' || projects === null || Array.isArray(projects)) {
    return emptyFile()
  }
  return { version: 1, projects: projects as TrustFile['projects'] }
}

/** Callers pass realpaths; resolving symlinks is `project.ts`'s responsibility. */
export function createTrustStore(filePath: string, fs: TrustFs): TrustStore {
  const tmpPath = `${filePath}.tmp`
  let writeQueue: Promise<void> = Promise.resolve()

  async function writeTrusted(realDir: string): Promise<void> {
    const file = await readTrustFile(filePath, fs)
    file.projects[realDir] = { trustedAt: new Date().toISOString() }
    await fs.mkdir(dirname(filePath))
    await fs.writeFile(tmpPath, JSON.stringify(file, null, 2))
    await fs.rename(tmpPath, filePath)
  }

  return {
    async isTrusted(realDir) {
      const file = await readTrustFile(filePath, fs)
      return Object.hasOwn(file.projects, realDir)
    },
    trust(realDir) {
      const run = writeQueue.then(() => writeTrusted(realDir))
      // A failed write must not poison later writes.
      writeQueue = run.catch(() => undefined)
      return run
    }
  }
}
