/**
 * Smoke for agent registration and the terminals' agent variables (phase
 * 4, T6). Runs as an Electron main entry, bundled and launched by
 * `run.mjs registration` (`pnpm smoke:registration`), with the modules
 * `src/main/index.ts` wires: the MCP server (its file in a temporary
 * directory), the registration service with the real `runCommand`, and the
 * terminal service with `dbrowserAgentEnv`.
 *
 * The agents' CLIs are stand-ins: `claude` and `codex` scripts in a
 * temporary `bin` folder, the only one on the PATH besides `/usr/bin` and
 * `/bin`, so the real CLIs and the user's agent config are never touched.
 * They record their argv and keep their servers in JSON files, answering
 * like Claude Code 2.1 and Codex (`agentRegistration.ts` names the sources).
 * The smoke checks that:
 *
 * 1. a PATH without the CLIs reports both as not detected;
 * 2. Register runs the exact add commands and both read back as registered;
 * 3. a regenerated token makes Claude Code stale (Codex stores no token),
 *    a moved port makes both stale, and Re-register (remove, then add with
 *    the new URL) fixes both;
 * 4. Remove leaves both not registered;
 * 5. no status or result carries the token;
 * 6. a project terminal spawned through the terminal service sees
 *    `DBROWSER_MCP_URL`, `DBROWSER_PROJECT_ID` and `DBROWSER_MCP_TOKEN`, and
 *    none of them while the server is down.
 *
 * The terminal's pty is a plain child process here (the pty host is a
 * separate build entry); the environment it gets is the service's own.
 *
 * Prints one `ok`/`FAIL` line per check and exits non-zero on a failure.
 */
import { spawn } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'

import type { McpAgentActionResult, McpAgentRegistration } from '../../src/shared/contracts/mcp'
import type { TerminalEvent } from '../../src/shared/contracts/terminal'
import { createAgentRegistrations } from '../../src/main/mcp/agentRegistration'
import { MCP_CONFIG_FILE_NAME, createMcpConfigStore } from '../../src/main/mcp/mcpConfigStore'
import { createMcpHttpServer, type McpConnection } from '../../src/main/mcp/mcpHttpServer'
import type { PtyHandle, PtyHostClient } from '../../src/main/pty/ptyHostClient'
import { runCommand } from '../../src/main/providers/runCommand'
import { dbrowserAgentEnv } from '../../src/main/terminal/terminalEnv'
import { createTerminalService } from '../../src/main/terminal/terminalService'

const PROJECT_ID = 'smoke-project'

let failures = 0
function check(label: string, ok: boolean, detail: unknown = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === '' ? '' : ` — ${String(detail)}`}`)
}

/** The stand-in CLI: `<runner> fake-cli.js <claude|codex> mcp …`. */
const FAKE_CLI = String.raw`
const fs = require('node:fs')
const path = require('node:path')
const [cli, ...args] = process.argv.slice(2)
const dir = __dirname
fs.appendFileSync(path.join(dir, 'argv.jsonl'), JSON.stringify([cli, ...args]) + '\n')
const stateFile = path.join(dir, 'state-' + cli + '.json')
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {}
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state))
const fail = (message) => { process.stderr.write(message + '\n'); process.exit(1) }
if (args[0] !== 'mcp') fail('unexpected command ' + args.join(' '))
const verb = args[1]
if (cli === 'claude') {
  if (verb === 'get') {
    const name = args[2]
    const server = state[name]
    if (!server) fail('No MCP server named "' + name + '". Configured servers: none')
    process.stdout.write([
      name + ':',
      '  Scope: User config (available in all your projects)',
      '  Status: ✓ Connected',
      '  Type: http',
      '  URL: ' + server.url,
      '  Headers:',
      '    ' + server.header,
      '',
      'To remove this server, run: claude mcp remove ' + name + ' -s user',
      ''
    ].join('\n'))
  } else if (verb === 'add') {
    const [, , , transport, , scope, name, url, flag, header] = args
    if (transport !== 'http' || scope !== 'user' || flag !== '--header') fail('bad add ' + args.join(' '))
    if (state[name]) fail('MCP server ' + name + ' already exists in user config')
    state[name] = { url, header }
    save()
    process.stdout.write('Added HTTP MCP server ' + name + ' with URL: ' + url + ' to user config\n')
  } else if (verb === 'remove') {
    const name = args[2]
    if (!state[name]) fail('No MCP server named "' + name + '" in user scope')
    delete state[name]
    save()
  } else fail('unexpected verb ' + verb)
} else if (cli === 'codex') {
  const name = args[2]
  if (verb === 'get') {
    const server = state[name]
    if (!server) fail("Error: No MCP server named '" + name + "' found.")
    process.stdout.write(JSON.stringify({
      name,
      enabled: true,
      transport: { type: 'streamable_http', url: server.url, bearer_token_env_var: server.envVar, http_headers: null }
    }, null, 2) + '\n')
  } else if (verb === 'add') {
    if (args[3] !== '--url' || args[5] !== '--bearer-token-env-var') fail('bad add ' + args.join(' '))
    state[name] = { url: args[4], envVar: args[6] }
    save()
  } else if (verb === 'remove') {
    if (!state[name]) { process.stdout.write("No MCP server named '" + name + "' found.\n"); process.exit(0) }
    delete state[name]
    save()
  } else fail('unexpected verb ' + verb)
}
`

async function writeFakeClis(bin: string): Promise<void> {
  await mkdir(bin)
  await writeFile(join(bin, 'fake-cli.js'), FAKE_CLI)
  for (const cli of ['claude', 'codex']) {
    const wrapper =
      '#!/bin/sh\n' +
      `ELECTRON_RUN_AS_NODE=1 exec "${process.execPath}" "${join(bin, 'fake-cli.js')}" ${cli} "$@"\n`
    await writeFile(join(bin, cli), wrapper)
    await chmod(join(bin, cli), 0o755)
  }
}

async function argvLog(bin: string): Promise<string[][]> {
  const text = await readFile(join(bin, 'argv.jsonl'), 'utf8').catch(() => '')
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as string[])
}

/** A pty stand-in: the shell as a plain child process with the requested environment. */
function childProcessPtyHost(): PtyHostClient {
  let nextId = 0
  return {
    spawn: async (options) => {
      const child = spawn(options.file, [...options.args], {
        cwd: options.cwd,
        env: options.env,
        stdio: ['pipe', 'pipe', 'pipe']
      })
      const handle: PtyHandle = {
        id: `pty-${++nextId}`,
        pid: child.pid ?? 0,
        write: (data) => {
          child.stdin.write(data)
        },
        resize: () => undefined,
        kill: (signal) => {
          child.kill((signal as NodeJS.Signals | undefined) ?? 'SIGHUP')
        },
        killGroup: (signal) => {
          child.kill(signal)
        },
        onData: (listener) => {
          const forward = (chunk: Buffer): void => listener(chunk.toString('utf8'))
          child.stdout.on('data', forward)
          child.stderr.on('data', forward)
          return () => {
            child.stdout.off('data', forward)
            child.stderr.off('data', forward)
          }
        },
        onExit: (listener) => {
          const done = (code: number | null): void => listener({ exitCode: code, signal: null })
          child.on('exit', done)
          return () => child.off('exit', done)
        }
      }
      return handle
    },
    dispose: () => undefined
  }
}

const states = (list: ReadonlyArray<McpAgentRegistration>): string =>
  list.map((item) => `${item.agent}:${item.state}`).join(',')

async function run(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'dbrowser-registration-smoke-'))
  const bin = join(directory, 'bin')
  const empty = join(directory, 'empty')
  await writeFakeClis(bin)
  await mkdir(empty)

  const mcpServer = createMcpHttpServer({
    config: createMcpConfigStore({ filePath: join(directory, MCP_CONFIG_FILE_NAME) }),
    serverInfo: { name: 'dbrowser', version: app.getVersion() },
    registerTools: () => undefined
  })
  let override: McpConnection | null = null
  let serverDown = false
  const connection = (): McpConnection | null =>
    serverDown ? null : (override ?? mcpServer.connection())
  const servicesFor = (path: string): ReturnType<typeof createAgentRegistrations> =>
    createAgentRegistrations({
      run: runCommand,
      ready: Promise.resolve(),
      connection,
      env: () => ({ HOME: directory, PATH: path }),
      cwd: () => directory,
      warn: (message) => console.log(`  (warning) ${message}`)
    })
  const registrations = servicesFor(`${bin}:/usr/bin:/bin`)
  const seen: unknown[] = []

  try {
    const status = await mcpServer.start()
    check('server running', status.state === 'running', status.error ?? '')
    const first = connection()
    if (first === null) throw new Error('The MCP server has no connection.')

    // 1. Not detected without the CLIs on the PATH.
    const missing = await servicesFor(empty).status()
    seen.push(missing)
    check(
      'CLIs missing from the PATH are not detected',
      states(missing) === 'claude:not-detected,codex:not-detected',
      states(missing)
    )

    // 2. Register.
    const before = await registrations.status()
    seen.push(before)
    check(
      'detected and not registered at first',
      states(before) === 'claude:not-registered,codex:not-registered',
      states(before)
    )
    const registered: McpAgentActionResult[] = [
      await registrations.apply({ agent: 'claude', action: 'register' }),
      await registrations.apply({ agent: 'codex', action: 'register' })
    ]
    seen.push(registered)
    check(
      'Register registers both',
      registered.every((result) => result.ok && result.registration.state === 'registered'),
      JSON.stringify(registered)
    )
    const adds = (await argvLog(bin)).filter((argv) => argv[2] === 'add')
    check(
      'the exact Claude Code add command',
      JSON.stringify(adds[0]) ===
        JSON.stringify([
          'claude',
          'mcp',
          'add',
          '--transport',
          'http',
          '--scope',
          'user',
          'dbrowser',
          first.url,
          '--header',
          `Authorization: Bearer ${first.token}`
        ])
    )
    check(
      'the exact Codex add command, without the token',
      JSON.stringify(adds[1]) ===
        JSON.stringify([
          'codex',
          'mcp',
          'add',
          'dbrowser',
          '--url',
          first.url,
          '--bearer-token-env-var',
          'DBROWSER_MCP_TOKEN'
        ]),
      JSON.stringify(adds[1])
    )

    // 3. Stale after a new token or a moved port, fixed by Re-register.
    await mcpServer.regenerateToken()
    const afterToken = await registrations.status()
    seen.push(afterToken)
    check(
      'a new token makes Claude Code stale, not Codex',
      states(afterToken) === 'claude:stale,codex:registered' &&
        /token/.test(afterToken[0]?.detail ?? ''),
      JSON.stringify(afterToken)
    )
    const current = connection()
    if (current === null) throw new Error('The MCP server has no connection.')
    override = { url: current.url.replace(/:\d+\//, ':1/'), token: current.token }
    const afterPort = await registrations.status()
    seen.push(afterPort)
    check(
      'a moved port makes both stale',
      states(afterPort) === 'claude:stale,codex:stale' &&
        afterPort.every((item) => item.detail?.includes(override?.url ?? '?')),
      JSON.stringify(afterPort)
    )
    const logBefore = (await argvLog(bin)).length
    const reregistered = [
      await registrations.apply({ agent: 'claude', action: 'reregister' }),
      await registrations.apply({ agent: 'codex', action: 'reregister' })
    ]
    seen.push(reregistered)
    check(
      'Re-register fixes both',
      reregistered.every((result) => result.ok && result.registration.state === 'registered'),
      JSON.stringify(reregistered)
    )
    const verbs = (await argvLog(bin))
      .slice(logBefore)
      .map(
        (argv) =>
          `${argv[0]} ${argv[2]}${argv[2] === 'add' && argv.includes(override?.url ?? '?') ? ' new-url' : ''}`
      )
    check(
      'Re-register removes, then adds the new URL',
      verbs.join(',') ===
        'claude remove,claude add new-url,claude get,codex remove,codex add new-url,codex get',
      verbs.join(',')
    )

    // 4. Remove.
    const removed = [
      await registrations.apply({ agent: 'claude', action: 'remove' }),
      await registrations.apply({ agent: 'codex', action: 'remove' })
    ]
    seen.push(removed, await registrations.status())
    check(
      'Remove leaves both not registered',
      removed.every((result) => result.ok && result.registration.state === 'not-registered'),
      JSON.stringify(removed)
    )

    // 5. No token in anything the renderer would get.
    const tokens = [first.token, current.token]
    const leaked = tokens.some((token) => JSON.stringify(seen).includes(token))
    check('no status or result carries the token', !leaked)

    // 6. A project terminal's environment.
    override = null
    const events: TerminalEvent[] = []
    const terminals = createTerminalService({
      ptyHost: childProcessPtyHost(),
      resolveProject: async (projectId) =>
        projectId === PROJECT_ID ? { workspaceRoot: directory } : null,
      emit: (event) => events.push(event),
      ready: Promise.resolve(),
      baseEnv: () => ({ PATH: '/usr/bin:/bin', SHELL: '/bin/sh', HOME: directory }),
      agentEnv: (projectId) => dbrowserAgentEnv(connection(), projectId),
      outputFlushMs: 1
    })
    const printEnv = async (terminalId: string): Promise<string> => {
      await terminals.open({ projectId: PROJECT_ID, terminalId, cols: 80, rows: 24 })
      terminals.write({
        terminalId,
        data:
          'printf "env:%s|%s|%s\\n" "$DBROWSER_MCP_URL" "$DBROWSER_PROJECT_ID" ' +
          '"${DBROWSER_MCP_TOKEN:+token}"; exit\n'
      })
      const deadline = Date.now() + 5_000
      while (Date.now() < deadline) {
        const output = events
          .filter((event) => event.type === 'output' && event.terminalId === terminalId)
          .map((event) => (event.type === 'output' ? event.data : ''))
          .join('')
        const line = output.match(/env:[^\n]*/)?.[0]
        if (line) return line
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      return 'no output'
    }
    const live = connection()
    const running = await printEnv('term-running')
    check(
      'a project terminal gets the MCP URL, its project and the token',
      running === `env:${live?.url}|${PROJECT_ID}|token`,
      running.replace(live?.token ?? '\0', '[token]')
    )
    serverDown = true
    const down = await printEnv('term-down')
    check('none of them while the server is down', down === 'env:||', down)
    await terminals.disposeAll()
  } finally {
    await mcpServer.close()
    await rm(directory, { recursive: true, force: true })
  }
}

app.whenReady().then(async () => {
  setTimeout(() => {
    console.log('FAIL smoke timed out')
    app.exit(1)
  }, 90_000).unref()
  try {
    await run()
  } catch (cause) {
    failures++
    console.log(
      'FAIL smoke threw —',
      cause instanceof Error ? (cause.stack ?? cause.message) : cause
    )
  }
  console.log(failures === 0 ? 'SMOKE PASSED' : `SMOKE FAILED (${failures})`)
  app.exit(failures === 0 ? 0 : 1)
})
