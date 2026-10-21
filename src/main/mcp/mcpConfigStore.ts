/**
 * The MCP server's port and bearer token, kept in `<userData>/mcp-server.json`
 * so agents registered once keep reaching the server across launches.
 *
 * The file holds a secret, so it is written with mode 0600: a temporary file
 * created 0600 in the same directory is renamed over it, which also tightens
 * a file that was looser before. A missing, corrupt or partly invalid file
 * falls back to no port (an ephemeral one is picked) and a fresh token.
 *
 * No Electron imports: the path is injected so tests use a temp dir.
 */
import { randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export const MCP_CONFIG_FILE_NAME = 'mcp-server.json'

const FILE_VERSION = 1
const FILE_MODE = 0o600
/** base64url of at least 32 bytes. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43,}$/

export interface McpConfig {
  /** The last port listened on; `null` before the first start. */
  readonly port: number | null
  readonly token: string
}

export interface McpConfigStore {
  readonly filePath: string
  /** Reads the file; invalid or missing values are replaced, never thrown. */
  load(): Promise<McpConfig>
  /** Writes the file atomically with mode 0600. */
  save(config: McpConfig): Promise<void>
}

/** A bearer token: 32 random bytes as base64url (43 characters). */
export function generateMcpToken(): string {
  return randomBytes(32).toString('base64url')
}

function isPort(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= 65_535
}

export function createMcpConfigStore(options: {
  readonly filePath: string
  readonly randomToken?: () => string
  readonly warn?: (message: string, cause?: unknown) => void
}): McpConfigStore {
  const { filePath } = options
  const randomToken = options.randomToken ?? generateMcpToken
  const warn = options.warn ?? ((message, cause) => console.warn(message, cause))

  const readRaw = async (): Promise<Record<string, unknown>> => {
    try {
      const parsed: unknown = JSON.parse(await readFile(filePath, 'utf8'))
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
      warn('The MCP server file is not an object; starting fresh.')
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
        warn('Could not read the MCP server file; starting fresh.', cause)
      }
    }
    return {}
  }

  return {
    filePath,

    load: async () => {
      const raw = await readRaw()
      return {
        port: isPort(raw.port) ? raw.port : null,
        token:
          typeof raw.token === 'string' && TOKEN_PATTERN.test(raw.token) ? raw.token : randomToken()
      }
    },

    save: async ({ port, token }) => {
      await mkdir(dirname(filePath), { recursive: true })
      const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
      const body = `${JSON.stringify({ version: FILE_VERSION, port, token }, null, 2)}\n`
      try {
        await writeFile(tempPath, body, { encoding: 'utf8', mode: FILE_MODE, flag: 'wx' })
        // The umask can only clear bits; set the mode explicitly anyway.
        await chmod(tempPath, FILE_MODE)
        await rename(tempPath, filePath)
      } catch (cause) {
        await rm(tempPath, { force: true }).catch(() => undefined)
        throw cause
      }
    }
  }
}
