// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Codex status probe: spawn `codex app-server`, run the JSON-RPC
 * `initialize` handshake (version from `userAgent`), send `initialized`, then
 * `account/read`. A missing account that `requiresOpenaiAuth` means signed
 * out. The process is always killed afterwards, and the whole probe has one
 * 10 s budget.
 *
 * Ported from upstream `apps/server/src/provider/CodexProvider.ts`
 * (`withCodexAppServerClient`, `probeCodexAppServerProvider`,
 * `accountProbeStatus`, `codexPlanLabel`, status messages) as plain
 * TypeScript. Not ported: managed Codex installs, `CODEX_HOME` / launch-arg
 * overrides, models, skills and rate limits. The account email is never read
 * into the snapshot.
 */
import { spawn } from 'node:child_process'
import type { Readable } from 'node:stream'

import type { ServerProvider } from '@shared/contracts/provider'
import { CodexAppServerClient } from './codexAppServerProtocol'
import { isCommandMissingError } from './runCommand'

export const CODEX_PROBE_TIMEOUT_MS = 10_000
const FORCE_KILL_AFTER_MS = 2_000
const CLIENT_NAME = 'dbrowser'
const DISPLAY_NAME = 'Codex'

/** The parts of a spawned `codex app-server` the probe uses. */
export interface CodexAppServerProcess {
  readonly stdin: { write(chunk: string): unknown }
  readonly stdout: Readable
  kill(signal?: NodeJS.Signals): boolean
}

export type SpawnCodexAppServer = () => Promise<CodexAppServerProcess>

type CodexAccount =
  | { readonly type: 'apiKey' }
  | { readonly type: 'chatgpt'; readonly planType?: string | null }
  | { readonly type: 'amazonBedrock' }
  | { readonly type: string }

interface CodexAccountResponse {
  readonly account: CodexAccount | null
  readonly requiresOpenaiAuth: boolean
}

class CodexProbeTimeoutError extends Error {
  constructor() {
    super('Timed out while checking Codex app-server provider status.')
    this.name = 'CodexProbeTimeoutError'
  }
}

export function buildCodexInitializeParams(version: string): Record<string, unknown> {
  return {
    clientInfo: { name: CLIENT_NAME, title: CLIENT_NAME, version },
    capabilities: { experimentalApi: true }
  }
}

/** The version is the token after the first `/` in the user agent. */
export function parseCodexVersion(userAgent: string): string | null {
  return userAgent.match(/\/([^\s]+)/)?.[1] ?? null
}

/** Shared with usage-limit sources, which report the same `planType` slugs. */
export function codexPlanLabel(planType: string | null | undefined): string | undefined {
  switch (planType) {
    case 'free':
      return 'ChatGPT Free Subscription'
    case 'go':
      return 'ChatGPT Go Subscription'
    case 'plus':
      return 'ChatGPT Plus Subscription'
    case 'pro':
      return 'ChatGPT Pro 20x Subscription'
    case 'prolite':
      return 'ChatGPT Pro 5x Subscription'
    case 'promax':
      return 'ChatGPT Pro Max Subscription'
    case 'team':
      return 'ChatGPT Team Subscription'
    case 'self_serve_business_prolite':
    case 'self_serve_business_usage_based':
    case 'business':
      return 'ChatGPT Business Subscription'
    case 'ent26':
    case 'enterprise_cbp_automation':
    case 'enterprise_cbp_usage_based':
    case 'enterprise':
      return 'ChatGPT Enterprise Subscription'
    case 'edu':
    case 'edu_plus':
    case 'edu_pro':
      return 'ChatGPT Edu Subscription'
    case 'unknown':
      return 'ChatGPT Subscription'
    default:
      return undefined
  }
}

function codexAccountAuthLabel(account: CodexAccount | null): string | undefined {
  if (!account) return undefined
  if (account.type === 'apiKey') return 'OpenAI API Key'
  if (account.type === 'amazonBedrock') return 'Amazon Bedrock'
  if (account.type !== 'chatgpt') return undefined
  return codexPlanLabel((account as { planType?: string | null }).planType)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function decodeAccountResponse(raw: unknown): CodexAccountResponse {
  if (!isRecord(raw)) throw new Error('Unexpected account/read response')
  const account =
    isRecord(raw.account) && typeof raw.account.type === 'string'
      ? (raw.account as CodexAccount)
      : null
  return { account, requiresOpenaiAuth: raw.requiresOpenaiAuth === true }
}

function accountProbeStatus(
  response: CodexAccountResponse
): Pick<ServerProvider, 'status' | 'auth' | 'message'> {
  if (response.account) {
    const label = codexAccountAuthLabel(response.account)
    return {
      status: 'ready',
      auth: { status: 'authenticated', ...(label ? { label } : {}) },
      message: null
    }
  }
  if (response.requiresOpenaiAuth) {
    return {
      status: 'error',
      auth: { status: 'unauthenticated' },
      message: 'Codex CLI is not authenticated. Run `codex login` and try again.'
    }
  }
  return { status: 'ready', auth: { status: 'unknown' }, message: null }
}

/** Spawns the real app-server; rejects with the spawn error (ENOENT when missing). */
export function spawnCodexAppServer(
  binaryPath = 'codex',
  env: NodeJS.ProcessEnv = process.env
): Promise<CodexAppServerProcess> {
  return new Promise((resolve, reject) => {
    const child = spawn(binaryPath, ['app-server'], {
      env,
      shell: false,
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.off('error', reject)
      // A failed write after the process exits must not crash the main process.
      child.stdin.on('error', () => undefined)
      child.on('error', () => undefined)
      resolve({
        stdin: child.stdin,
        stdout: child.stdout,
        kill: (signal) => {
          const sent = child.kill(signal)
          setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
          }, FORCE_KILL_AFTER_MS).unref()
          return sent
        }
      })
    })
  })
}

async function readCodexStatus(
  client: CodexAppServerClient,
  clientVersion: string
): Promise<{ version: string | null; account: CodexAccountResponse }> {
  const initialize = await client.request('initialize', buildCodexInitializeParams(clientVersion))
  client.notify('initialized')
  const userAgent =
    isRecord(initialize) && typeof initialize.userAgent === 'string' ? initialize.userAgent : ''
  const account = decodeAccountResponse(await client.request('account/read', {}))
  return { version: parseCodexVersion(userAgent), account }
}

export interface CodexProbeOptions {
  readonly spawnAppServer?: SpawnCodexAppServer
  readonly clientVersion?: string
  readonly timeoutMs?: number
  readonly now?: () => Date
}

export async function checkCodexProviderStatus(
  options: CodexProbeOptions = {}
): Promise<ServerProvider> {
  const spawnAppServer = options.spawnAppServer ?? (() => spawnCodexAppServer())
  const timeoutMs = options.timeoutMs ?? CODEX_PROBE_TIMEOUT_MS
  const checkedAt = (options.now ?? (() => new Date()))().toISOString()
  const snapshot = (
    probe: Pick<ServerProvider, 'installed' | 'version' | 'status' | 'auth' | 'message'>
  ): ServerProvider => ({ provider: 'codex', displayName: DISPLAY_NAME, ...probe, checkedAt })

  let appServer: CodexAppServerProcess
  try {
    appServer = await spawnAppServer()
  } catch (error) {
    if (isCommandMissingError(error)) {
      return snapshot({
        installed: false,
        version: null,
        status: 'error',
        auth: { status: 'unknown' },
        message:
          'Could not start Codex CLI (`codex`). Installing ChatGPT or Codex desktop may not add codex to PATH.'
      })
    }
    return snapshot({
      installed: true,
      version: null,
      status: 'error',
      auth: { status: 'unknown' },
      message: `Codex app-server provider probe failed: ${errorMessage(error)}.`
    })
  }

  const client = new CodexAppServerClient({ input: appServer.stdout, output: appServer.stdin })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      readCodexStatus(client, options.clientVersion ?? '0.0.0'),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new CodexProbeTimeoutError()), timeoutMs)
      })
    ])
    return snapshot({
      installed: true,
      version: result.version,
      ...accountProbeStatus(result.account)
    })
  } catch (error) {
    return snapshot({
      installed: true,
      version: null,
      status: 'error',
      auth: { status: 'unknown' },
      message:
        error instanceof CodexProbeTimeoutError
          ? error.message
          : `Codex app-server provider probe failed: ${errorMessage(error)}.`
    })
  } finally {
    clearTimeout(timer)
    client.close()
    appServer.kill('SIGTERM')
  }
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/\.$/, '')
}
