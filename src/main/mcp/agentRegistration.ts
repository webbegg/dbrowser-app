/**
 * Registers dbrowser's MCP server with the coding agents' CLIs, on the
 * user's click in Settings → Agent tools. Main runs the CLIs (never the
 * renderer), with the login shell's PATH (macOS GUI apps do not inherit it;
 * `installShellEnvironment` repairs `process.env` and `ready` waits for it),
 * from the user's home folder (so a project's own config does not answer),
 * as an argument array without a shell, bounded by a timeout. Results
 * reach the renderer as `McpAgentRegistration`s: never the token, the argv
 * or raw output that could hold it (`redactSecrets`), and nothing here
 * logs them.
 *
 * Claude Code (checked against Claude Code 2.1.306):
 * - register: `claude mcp add --transport http --scope user dbrowser <url>
 *   --header "Authorization: Bearer <token>"` (`--header` is variadic, so
 *   it goes last). Claude Code keeps the header in plain text in its user
 *   config (`~/.claude.json`).
 * - read: `claude mcp get dbrowser` prints the scope, type, URL and the
 *   header in plain text; exit 1 with `No MCP server named …` when absent.
 * - remove: `claude mcp remove dbrowser --scope user`; exit 1 with `No MCP
 *   server named …` when absent, which counts as removed.
 *
 * Codex: `codex mcp add` takes no static headers; a streamable HTTP server
 * gets its bearer token from an environment variable named at registration
 * (`--bearer-token-env-var`), so Codex stores only the URL and the variable
 * name in `~/.codex/config.toml`, and dbrowser's terminals set that variable
 * (`dbrowserAgentEnv`). Source: openai/codex `codex-rs/cli/src/mcp_cmd.rs`
 * (`AddMcpStreamableHttpArgs`: `--url`, `--bearer-token-env-var`; `get
 * --json` prints `transport.{type, url, bearer_token_env_var}`; `remove`
 * prints `No MCP server named …` and succeeds when absent) and
 * `codex-rs/config/src/mcp_types.rs` (`StreamableHttp.bearer_token_env_var`),
 * https://github.com/openai/codex/blob/main/codex-rs/cli/src/mcp_cmd.rs
 * (read 2026-10-21; Codex is not installed on the development machine, so
 * the smoke uses a stand-in CLI).
 *
 * A registration is `stale` when it no longer matches the running server:
 * the port moved (the persisted port was taken), the token was regenerated
 * (Claude Code only: Codex stores no token), or it sits in another scope or
 * transport. Re-register replaces it. Actions run one at a time per agent.
 */
import type {
  McpAgentAction,
  McpAgentActionInput,
  McpAgentActionResult,
  McpAgentId,
  McpAgentRegistration
} from '@shared/contracts/mcp'
import { MCP_AGENT_IDS } from '@shared/contracts/mcp'
import { isCommandMissingError, type CommandOutput, type RunCommand } from '../providers/runCommand'
import { DBROWSER_MCP_TOKEN_ENV } from '../terminal/terminalEnv'
import type { McpConnection } from './mcpHttpServer'

/** The name dbrowser registers under in every agent. */
export const MCP_SERVER_NAME = 'dbrowser'

/** How long one CLI call may take (`claude mcp get` health-checks the server). */
export const AGENT_CLI_TIMEOUT_MS = 20_000

/** The longest CLI message passed on to the renderer. */
const MAX_DETAIL_LENGTH = 300

const DISPLAY_NAMES: Record<McpAgentId, string> = { claude: 'Claude Code', codex: 'Codex' }

export interface AgentCli {
  readonly command: string
  get(name: string): string[]
  add(name: string, connection: McpConnection): string[]
  remove(name: string): string[]
}

export const AGENT_CLIS: Record<McpAgentId, AgentCli> = {
  claude: {
    command: 'claude',
    get: (name) => ['mcp', 'get', name],
    add: (name, connection) => [
      'mcp',
      'add',
      '--transport',
      'http',
      '--scope',
      'user',
      name,
      connection.url,
      '--header',
      `Authorization: Bearer ${connection.token}`
    ],
    remove: (name) => ['mcp', 'remove', name, '--scope', 'user']
  },
  codex: {
    command: 'codex',
    get: (name) => ['mcp', 'get', name, '--json'],
    add: (name, connection) => [
      'mcp',
      'add',
      name,
      '--url',
      connection.url,
      '--bearer-token-env-var',
      DBROWSER_MCP_TOKEN_ENV
    ],
    remove: (name) => ['mcp', 'remove', name]
  }
}

/** What `claude mcp get` says about a server. */
export interface ClaudeRegistrationRead {
  /** `user`, `local`, `project`, or the first word of another scope, lower-cased. */
  readonly scope: string
  readonly type: string
  readonly url: string | null
  /** The `Authorization` header value, or `null` without one. */
  readonly authorization: string | null
}

/** What `codex mcp get --json` says about a server. */
export interface CodexRegistrationRead {
  readonly type: string
  readonly url: string | null
  readonly bearerTokenEnvVar: string | null
}

/** Reads `claude mcp get <name>`; `null` without a scope and a type. */
export function parseClaudeMcpGet(stdout: string): ClaudeRegistrationRead | null {
  const field = (label: string): string | null => {
    const match = stdout.match(new RegExp(`^\\s+${label}:[ \\t]*(.+)$`, 'mi'))
    return match?.[1]?.trim() ?? null
  }
  const scope = field('Scope')
  const type = field('Type')
  if (scope === null || type === null) return null
  return {
    scope: scope.split(/\s+/)[0]?.toLowerCase() ?? '',
    type: type.toLowerCase(),
    url: field('URL'),
    authorization: field('Authorization')
  }
}

/** Reads `codex mcp get <name> --json`; `null` for anything but that JSON. */
export function parseCodexMcpGet(stdout: string): CodexRegistrationRead | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return null
  }
  const transport = (parsed as { transport?: unknown } | null)?.transport
  if (typeof transport !== 'object' || transport === null) return null
  const { type, url, bearer_token_env_var: envVar } = transport as Record<string, unknown>
  if (typeof type !== 'string') return null
  return {
    type,
    url: typeof url === 'string' ? url : null,
    bearerTokenEnvVar: typeof envVar === 'string' ? envVar : null
  }
}

/** Whether a CLI's output says the server is not configured. */
export function isServerNotFound(output: CommandOutput): boolean {
  return /No MCP server named/i.test(`${output.stderr}\n${output.stdout}`)
}

/** `text` with every secret and any bearer credential replaced. */
export function redactSecrets(text: string, secrets: ReadonlyArray<string>): string {
  let redacted = text
  for (const secret of secrets) {
    if (secret.length > 0) redacted = redacted.split(secret).join('[redacted]')
  }
  return redacted.replace(/(Bearer\s+)(?!\[redacted\])\S+/gi, '$1[redacted]')
}

type RegistrationRead =
  | { readonly agent: 'claude'; readonly read: ClaudeRegistrationRead }
  | { readonly agent: 'codex'; readonly read: CodexRegistrationRead }

/** The state of a registration the CLI reported, against the running server (or `null`). */
export function registrationOf(
  agent: McpAgentId,
  read: ClaudeRegistrationRead | CodexRegistrationRead,
  connection: McpConnection | null
): McpAgentRegistration {
  const found = { agent, read } as RegistrationRead
  const registeredUrl = found.read.url ?? undefined
  const base = registeredUrl === undefined ? { agent } : { agent, registeredUrl }
  const stale = (detail: string): McpAgentRegistration => ({ ...base, state: 'stale', detail })

  if (found.agent === 'claude') {
    if (found.read.scope !== 'user') {
      return stale(`Registered in Claude Code's ${found.read.scope} scope, not the user scope.`)
    }
    if (found.read.type !== 'http') return stale(`Registered as a ${found.read.type} server.`)
  } else if (found.read.type !== 'streamable_http') {
    return stale(`Registered as a ${found.read.type} server.`)
  } else if (found.read.bearerTokenEnvVar !== DBROWSER_MCP_TOKEN_ENV) {
    return stale(`Codex does not read the token from ${DBROWSER_MCP_TOKEN_ENV}.`)
  }

  if (connection === null) {
    return {
      ...base,
      state: 'registered',
      detail: "Not checked: dbrowser's MCP server is not running."
    }
  }
  if (found.read.url !== connection.url) {
    return stale(
      `It points at ${found.read.url ?? 'no URL'}; dbrowser now listens on ${connection.url}.`
    )
  }
  if (found.agent === 'claude' && found.read.authorization !== `Bearer ${connection.token}`) {
    return stale('Its token is out of date (the token was regenerated).')
  }
  return { ...base, state: 'registered' }
}

export interface AgentRegistrationsOptions {
  readonly run: RunCommand
  /** Settles once the login-shell PATH is in place. */
  readonly ready: Promise<unknown>
  /** The running server's URL and token, or `null`. */
  readonly connection: () => McpConnection | null
  /** The environment the CLIs run with (`process.env` after `ready`). */
  readonly env: () => NodeJS.ProcessEnv
  /** The folder the CLIs run in (the user's home). */
  readonly cwd: () => string
  readonly timeoutMs?: number
  readonly warn?: (message: string) => void
}

export interface AgentRegistrations {
  /** Every agent's registration, read from its CLI. */
  status(): Promise<McpAgentRegistration[]>
  /** Registers, re-registers or removes dbrowser in one agent's CLI. */
  apply(input: McpAgentActionInput): Promise<McpAgentActionResult>
}

class CliMissingError extends Error {}

export function createAgentRegistrations(options: AgentRegistrationsOptions): AgentRegistrations {
  const timeoutMs = options.timeoutMs ?? AGENT_CLI_TIMEOUT_MS
  const warn = options.warn ?? ((message) => console.warn(message))
  const queues = new Map<McpAgentId, Promise<unknown>>()

  /** Secrets that must never leave: the current token. */
  const secrets = (): string[] => {
    const token = options.connection()?.token
    return token ? [token] : []
  }

  const clip = (text: string): string => {
    const clean = redactSecrets(text.trim(), secrets()).replace(/\s+/g, ' ')
    return clean.length > MAX_DETAIL_LENGTH ? `${clean.slice(0, MAX_DETAIL_LENGTH - 1)}…` : clean
  }

  const run = async (agent: McpAgentId, args: string[]): Promise<CommandOutput> => {
    await options.ready
    try {
      return await options.run(AGENT_CLIS[agent].command, args, {
        timeoutMs,
        env: options.env(),
        cwd: options.cwd()
      })
    } catch (cause) {
      if (isCommandMissingError(cause)) throw new CliMissingError()
      throw new Error(clip(cause instanceof Error ? cause.message : String(cause)))
    }
  }

  const failureOf = (output: CommandOutput): string =>
    clip(output.stderr || output.stdout) || `exit code ${String(output.code)}`

  const read = async (agent: McpAgentId): Promise<McpAgentRegistration> => {
    let output: CommandOutput
    try {
      output = await run(agent, AGENT_CLIS[agent].get(MCP_SERVER_NAME))
    } catch (cause) {
      if (cause instanceof CliMissingError) return { agent, state: 'not-detected' }
      return { agent, state: 'error', detail: (cause as Error).message }
    }
    if (output.code !== 0) {
      if (isServerNotFound(output)) return { agent, state: 'not-registered' }
      return { agent, state: 'error', detail: failureOf(output) }
    }
    const parsed =
      agent === 'claude' ? parseClaudeMcpGet(output.stdout) : parseCodexMcpGet(output.stdout)
    if (parsed === null) {
      return {
        agent,
        state: 'error',
        detail: `Could not read the answer of ${AGENT_CLIS[agent].command} mcp get.`
      }
    }
    return registrationOf(agent, parsed, options.connection())
  }

  /** Runs a mutating command; a "not found" from remove counts as done. */
  const mutate = async (agent: McpAgentId, args: string[], removing: boolean): Promise<void> => {
    const output = await run(agent, args)
    if (output.code === 0 || (removing && isServerNotFound(output))) return
    throw new Error(failureOf(output))
  }

  const perform = async (agent: McpAgentId, action: McpAgentAction): Promise<void> => {
    const cli = AGENT_CLIS[agent]
    if (action === 'remove') {
      await mutate(agent, cli.remove(MCP_SERVER_NAME), true)
      return
    }
    const connection = options.connection()
    if (connection === null) {
      throw new Error("dbrowser's MCP server is not running; start dbrowser again and retry.")
    }
    if (action === 'reregister') await mutate(agent, cli.remove(MCP_SERVER_NAME), true)
    await mutate(agent, cli.add(MCP_SERVER_NAME, connection), false)
  }

  const apply = async ({ agent, action }: McpAgentActionInput): Promise<McpAgentActionResult> => {
    let error: string | undefined
    try {
      await perform(agent, action)
    } catch (cause) {
      error =
        cause instanceof CliMissingError
          ? `${DISPLAY_NAMES[agent]} was not found on your PATH.`
          : (cause as Error).message
      warn(`Could not ${action} dbrowser in ${DISPLAY_NAMES[agent]}: ${error}`)
    }
    const registration = await read(agent)
    return error === undefined ? { ok: true, registration } : { ok: false, registration, error }
  }

  /** Runs `task` after every earlier task of the agent settled. */
  const serialized = <T>(agent: McpAgentId, task: () => Promise<T>): Promise<T> => {
    const previous = queues.get(agent) ?? Promise.resolve()
    const next = previous.then(task, task)
    queues.set(
      agent,
      next.catch(() => undefined)
    )
    return next
  }

  return {
    status: () => Promise.all(MCP_AGENT_IDS.map((agent) => serialized(agent, () => read(agent)))),
    apply: (input) => serialized(input.agent, () => apply(input))
  }
}
