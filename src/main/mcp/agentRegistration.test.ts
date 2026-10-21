import { describe, expect, it, vi } from 'vitest'

import { DBROWSER_MCP_TOKEN_ENV } from '../terminal/terminalEnv'
import type { CommandOutput, RunCommandOptions } from '../providers/runCommand'
import {
  AGENT_CLIS,
  MCP_SERVER_NAME,
  type ClaudeRegistrationRead,
  createAgentRegistrations,
  type AgentRegistrations,
  parseClaudeMcpGet,
  parseCodexMcpGet,
  redactSecrets,
  registrationOf
} from './agentRegistration'

const TOKEN = 't'.repeat(43)
const CONNECTION = { url: 'http://127.0.0.1:47123/mcp', token: TOKEN }

/** `claude mcp get <name>` of Claude Code 2.1, as printed for a user-scope HTTP server. */
function claudeGetOutput(
  url: string,
  token: string,
  scope = 'User config (available in all your projects)'
): string {
  return [
    'dbrowser:',
    `  Scope: ${scope}`,
    '  Status: ✓ Connected',
    '  Type: http',
    `  URL: ${url}`,
    '  Headers:',
    `    Authorization: Bearer ${token}`,
    '',
    'To remove this server, run: claude mcp remove dbrowser -s user',
    ''
  ].join('\n')
}

/** `codex mcp get <name> --json` for a streamable HTTP server. */
function codexGetOutput(url: string, envVar: string | null = DBROWSER_MCP_TOKEN_ENV): string {
  return JSON.stringify({
    name: 'dbrowser',
    enabled: true,
    disabled_reason: null,
    transport: {
      type: 'streamable_http',
      url,
      bearer_token_env_var: envVar,
      http_headers: null,
      env_http_headers: null,
      http_headers_helper: null
    },
    enabled_tools: null,
    disabled_tools: null,
    startup_timeout_sec: null,
    tool_timeout_sec: null
  })
}

describe('agent CLI commands', () => {
  it('builds the Claude Code commands at user scope, header last', () => {
    expect(AGENT_CLIS.claude.command).toBe('claude')
    expect(AGENT_CLIS.claude.get(MCP_SERVER_NAME)).toEqual(['mcp', 'get', 'dbrowser'])
    expect(AGENT_CLIS.claude.add(MCP_SERVER_NAME, CONNECTION)).toEqual([
      'mcp',
      'add',
      '--transport',
      'http',
      '--scope',
      'user',
      'dbrowser',
      CONNECTION.url,
      '--header',
      `Authorization: Bearer ${TOKEN}`
    ])
    expect(AGENT_CLIS.claude.remove(MCP_SERVER_NAME)).toEqual([
      'mcp',
      'remove',
      'dbrowser',
      '--scope',
      'user'
    ])
  })

  it('builds the Codex commands with the token read from an environment variable', () => {
    expect(AGENT_CLIS.codex.command).toBe('codex')
    expect(AGENT_CLIS.codex.get(MCP_SERVER_NAME)).toEqual(['mcp', 'get', 'dbrowser', '--json'])
    const add = AGENT_CLIS.codex.add(MCP_SERVER_NAME, CONNECTION)
    expect(add).toEqual([
      'mcp',
      'add',
      'dbrowser',
      '--url',
      CONNECTION.url,
      '--bearer-token-env-var',
      DBROWSER_MCP_TOKEN_ENV
    ])
    expect(add.join(' ')).not.toContain(TOKEN)
    expect(AGENT_CLIS.codex.remove(MCP_SERVER_NAME)).toEqual(['mcp', 'remove', 'dbrowser'])
  })
})

describe('parseClaudeMcpGet', () => {
  it('reads the scope, transport, URL and authorization header', () => {
    expect(parseClaudeMcpGet(claudeGetOutput(CONNECTION.url, TOKEN))).toEqual({
      scope: 'user',
      type: 'http',
      url: CONNECTION.url,
      authorization: `Bearer ${TOKEN}`
    })
  })

  it('reads other scopes and a server without headers', () => {
    const local = claudeGetOutput(
      CONNECTION.url,
      TOKEN,
      'Local config (private to you in this project)'
    )
      .split('\n')
      .filter((line) => !line.includes('Authorization') && !line.includes('Headers'))
      .join('\n')
    expect(parseClaudeMcpGet(local)).toEqual({
      scope: 'local',
      type: 'http',
      url: CONNECTION.url,
      authorization: null
    })
  })

  it('returns null for output it does not understand', () => {
    expect(parseClaudeMcpGet('')).toBeNull()
    expect(parseClaudeMcpGet('dbrowser:\n  Scope: User config\n')).toBeNull()
  })
})

describe('parseCodexMcpGet', () => {
  it('reads the transport, URL and token variable', () => {
    expect(parseCodexMcpGet(codexGetOutput(CONNECTION.url))).toEqual({
      type: 'streamable_http',
      url: CONNECTION.url,
      bearerTokenEnvVar: DBROWSER_MCP_TOKEN_ENV
    })
  })

  it('reads a stdio server as a transport without a URL, and refuses non-JSON', () => {
    expect(
      parseCodexMcpGet(JSON.stringify({ transport: { type: 'stdio', command: 'x', args: [] } }))
    ).toEqual({ type: 'stdio', url: null, bearerTokenEnvVar: null })
    expect(parseCodexMcpGet('Error: nope')).toBeNull()
  })
})

describe('registrationOf', () => {
  const claude = (url: string, token: string, scope = 'user'): ClaudeRegistrationRead => ({
    scope,
    type: 'http',
    url,
    authorization: `Bearer ${token}`
  })

  it('is registered when the URL and token match the running server', () => {
    expect(registrationOf('claude', claude(CONNECTION.url, TOKEN), CONNECTION)).toEqual({
      agent: 'claude',
      state: 'registered',
      registeredUrl: CONNECTION.url
    })
  })

  it('is stale when the port moved or the token was regenerated, without saying the token', () => {
    const moved = registrationOf('claude', claude('http://127.0.0.1:50000/mcp', TOKEN), CONNECTION)
    expect(moved).toMatchObject({ state: 'stale', registeredUrl: 'http://127.0.0.1:50000/mcp' })
    expect(moved.detail).toContain(CONNECTION.url)
    const rotated = registrationOf('claude', claude(CONNECTION.url, 'old-token'), CONNECTION)
    expect(rotated).toMatchObject({ state: 'stale' })
    expect(rotated.detail).toMatch(/token/)
    expect(JSON.stringify([moved, rotated])).not.toContain(TOKEN)
    expect(JSON.stringify(rotated)).not.toContain('old-token')
  })

  it('is stale when registered in another scope or transport', () => {
    expect(
      registrationOf('claude', claude(CONNECTION.url, TOKEN, 'local'), CONNECTION)
    ).toMatchObject({
      state: 'stale',
      detail: expect.stringMatching(/local scope/)
    })
    expect(
      registrationOf(
        'claude',
        { scope: 'user', type: 'stdio', url: null, authorization: null },
        CONNECTION
      )
    ).toMatchObject({ state: 'stale' })
  })

  it('compares Codex by URL and token variable (Codex stores no token)', () => {
    const codex = {
      type: 'streamable_http',
      url: CONNECTION.url,
      bearerTokenEnvVar: DBROWSER_MCP_TOKEN_ENV
    }
    expect(registrationOf('codex', codex, CONNECTION)).toMatchObject({ state: 'registered' })
    expect(
      registrationOf('codex', { ...codex, bearerTokenEnvVar: 'OTHER' }, CONNECTION)
    ).toMatchObject({ state: 'stale', detail: expect.stringMatching(DBROWSER_MCP_TOKEN_ENV) })
    expect(
      registrationOf('codex', { ...codex, url: 'http://127.0.0.1:1/mcp' }, CONNECTION)
    ).toMatchObject({ state: 'stale' })
  })

  it('cannot compare while the server is not running', () => {
    expect(registrationOf('claude', claude(CONNECTION.url, TOKEN), null)).toMatchObject({
      state: 'registered',
      detail: expect.stringMatching(/not running/)
    })
  })
})

describe('redactSecrets', () => {
  it('replaces every occurrence of a secret, including bearer headers', () => {
    expect(redactSecrets(`failed: Authorization: Bearer ${TOKEN} (${TOKEN})`, [TOKEN])).toBe(
      'failed: Authorization: Bearer [redacted] ([redacted])'
    )
    expect(redactSecrets('Authorization: Bearer other-secret', [])).toBe(
      'Authorization: Bearer [redacted]'
    )
  })
})

interface FakeCall {
  readonly command: string
  readonly args: readonly string[]
  readonly options: RunCommandOptions
}

type Responder = (command: string, args: readonly string[]) => CommandOutput | Error

function enoent(): Error {
  return Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' })
}

interface Setup {
  readonly registrations: AgentRegistrations
  readonly calls: FakeCall[]
  readonly warnings: string[]
}

function setup(respond: Responder, connection: typeof CONNECTION | null = CONNECTION): Setup {
  const calls: FakeCall[] = []
  const warnings: string[] = []
  const run = vi.fn(
    async (command: string, args: readonly string[], options: RunCommandOptions) => {
      calls.push({ command, args, options })
      const answer = respond(command, args)
      if (answer instanceof Error) throw answer
      return answer
    }
  )
  const registrations = createAgentRegistrations({
    run,
    ready: Promise.resolve(),
    connection: () => connection,
    env: () => ({ PATH: '/login/shell/bin' }),
    cwd: () => '/Users/someone',
    warn: (message) => warnings.push(message)
  })
  return { registrations, calls, warnings }
}

const ok = (stdout = ''): CommandOutput => ({ code: 0, stdout, stderr: '' })
const fail = (stderr: string, stdout = ''): CommandOutput => ({ code: 1, stdout, stderr })
const notFound = (): CommandOutput =>
  fail('No MCP server named "dbrowser". Configured servers: context7')

describe('createAgentRegistrations', () => {
  it('reports a missing CLI as not detected', async () => {
    const { registrations } = setup(() => enoent())
    expect(await registrations.status()).toEqual([
      { agent: 'claude', state: 'not-detected' },
      { agent: 'codex', state: 'not-detected' }
    ])
  })

  it('reads each CLI with the login-shell environment from the home folder', async () => {
    const { registrations, calls } = setup((command) =>
      command === 'claude' ? ok(claudeGetOutput(CONNECTION.url, TOKEN)) : notFound()
    )
    expect(await registrations.status()).toEqual([
      { agent: 'claude', state: 'registered', registeredUrl: CONNECTION.url },
      { agent: 'codex', state: 'not-registered' }
    ])
    expect(calls.map((call) => [call.command, ...call.args])).toEqual([
      ['claude', 'mcp', 'get', 'dbrowser'],
      ['codex', 'mcp', 'get', 'dbrowser', '--json']
    ])
    expect(calls[0]?.options).toMatchObject({
      env: { PATH: '/login/shell/bin' },
      cwd: '/Users/someone'
    })
    expect(calls[0]?.options.timeoutMs).toBeGreaterThan(0)
  })

  it('registers with the add command and reports the new status', async () => {
    let registered = false
    const { registrations, calls } = setup((_command, args) => {
      if (args[1] === 'add') {
        registered = true
        return ok('Added HTTP MCP server dbrowser')
      }
      return registered ? ok(claudeGetOutput(CONNECTION.url, TOKEN)) : notFound()
    })
    const result = await registrations.apply({ agent: 'claude', action: 'register' })
    expect(result).toEqual({
      ok: true,
      registration: { agent: 'claude', state: 'registered', registeredUrl: CONNECTION.url }
    })
    expect(calls.map((call) => call.args[1])).toEqual(['add', 'get'])
    expect(JSON.stringify(result)).not.toContain(TOKEN)
  })

  it('re-registers by removing first, and removes', async () => {
    const { registrations, calls } = setup((_command, args) =>
      args[1] === 'get' ? notFound() : ok()
    )
    await registrations.apply({ agent: 'codex', action: 'reregister' })
    expect(calls.map((call) => call.args.slice(0, 2).join(' '))).toEqual([
      'mcp remove',
      'mcp add',
      'mcp get'
    ])
    const removed = await registrations.apply({ agent: 'codex', action: 'remove' })
    expect(removed).toEqual({ ok: true, registration: { agent: 'codex', state: 'not-registered' } })
  })

  it('treats removing a server that is already gone as done', async () => {
    const { registrations } = setup((_command, args) => {
      if (args[1] === 'remove') return fail('No MCP server named "dbrowser" in user scope')
      if (args[1] === 'add') return ok()
      return notFound()
    })
    const result = await registrations.apply({ agent: 'claude', action: 'remove' })
    expect(result.ok).toBe(true)
    const again = await registrations.apply({ agent: 'claude', action: 'reregister' })
    expect(again.ok).toBe(true)
  })

  it('reports a failed command without the token, and never logs it', async () => {
    const { registrations, warnings } = setup((_command, args) =>
      args[1] === 'add'
        ? fail(`Invalid header "Authorization: Bearer ${TOKEN}" for ${TOKEN}`)
        : notFound()
    )
    const result = await registrations.apply({ agent: 'claude', action: 'register' })
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/Invalid header/)
    expect(JSON.stringify(result)).not.toContain(TOKEN)
    expect(warnings.join('\n')).not.toContain(TOKEN)
  })

  it('refuses to register while the server is not running', async () => {
    const { registrations, calls } = setup(() => notFound(), null)
    const result = await registrations.apply({ agent: 'claude', action: 'register' })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/not running/) })
    expect(calls.every((call) => call.args[1] !== 'add')).toBe(true)
  })

  it('refuses an action for a CLI that is not installed', async () => {
    const { registrations } = setup(() => enoent())
    const result = await registrations.apply({ agent: 'codex', action: 'register' })
    expect(result).toMatchObject({
      ok: false,
      registration: { state: 'not-detected' },
      error: expect.stringMatching(/Codex/)
    })
  })

  it('reports output it cannot read as an error state', async () => {
    const { registrations } = setup(() => ok('something unexpected'))
    const [claude] = await registrations.status()
    expect(claude).toMatchObject({ agent: 'claude', state: 'error' })
  })

  it('reports a timed-out CLI as an error', async () => {
    const timeout = Object.assign(new Error('claude timed out after 20000ms.'), {
      name: 'CommandTimeoutError'
    })
    const { registrations } = setup(() => timeout)
    const [claude] = await registrations.status()
    expect(claude).toMatchObject({ state: 'error', detail: expect.stringMatching(/timed out/) })
  })

  it('runs one action per agent at a time', async () => {
    let active = 0
    let maxActive = 0
    const registrations = createAgentRegistrations({
      run: async () => {
        active += 1
        maxActive = Math.max(maxActive, active)
        await new Promise((resolve) => setTimeout(resolve, 5))
        active -= 1
        return notFound()
      },
      ready: Promise.resolve(),
      connection: () => CONNECTION,
      env: () => ({}),
      cwd: () => '/'
    })
    await Promise.all([
      registrations.apply({ agent: 'claude', action: 'remove' }),
      registrations.apply({ agent: 'claude', action: 'reregister' })
    ])
    expect(maxActive).toBe(1)
  })
})
