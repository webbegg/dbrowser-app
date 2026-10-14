// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Claude Code status probe.
 *
 * 1. `claude --version` (4 s): ENOENT means not installed.
 * 2. `claude auth status --json` (10 s): a read-only status command that
 *    prints `{ loggedIn, authMethod, apiProvider, subscriptionType, … }` and
 *    exits 0 when signed in, 1 when signed out (still printing the JSON).
 *
 * Upstream reads the same account signals from a never-prompting Claude Agent
 * SDK session instead; dbrowser uses the CLI's status command so phase 1 does
 * not depend on the SDK. The version parsing, auth-label helpers and status
 * messages are ported from upstream `ClaudeProvider.ts` and `snapshotProbe.ts`.
 * Emails, org ids and org names in the status output are never read into the
 * snapshot.
 */
import type { ServerProvider } from '@shared/contracts/provider'
import {
  CommandTimeoutError,
  isCommandMissingError,
  runCommand,
  type RunCommand
} from './runCommand'

export const CLAUDE_VERSION_TIMEOUT_MS = 4_000
export const CLAUDE_AUTH_TIMEOUT_MS = 10_000
const DISPLAY_NAME = 'Claude Code'

export interface ClaudeAuthStatus {
  readonly loggedIn: boolean
  readonly authMethod?: string
  readonly apiProvider?: string
  readonly subscriptionType?: string
}

export function parseGenericCliVersion(output: string): string | null {
  // "opencode v2.0.3"-style output: the optional "v" has to be consumed first,
  // since "v2" itself contains no word boundary.
  const match = output.match(/\bv?(\d+\.\d+\.\d+)\b/)
  return match?.[1] ?? null
}

/** Reads only the non-identifying fields of `claude auth status --json`. */
export function parseClaudeAuthStatus(stdout: string): ClaudeAuthStatus | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  const record = parsed as Record<string, unknown>
  if (typeof record.loggedIn !== 'boolean') return null
  const text = (key: string): string | undefined =>
    typeof record[key] === 'string' && (record[key] as string).length > 0
      ? (record[key] as string)
      : undefined
  const authMethod = text('authMethod')
  const apiProvider = text('apiProvider')
  const subscriptionType = text('subscriptionType')
  return {
    loggedIn: record.loggedIn,
    ...(authMethod ? { authMethod } : {}),
    ...(apiProvider ? { apiProvider } : {}),
    ...(subscriptionType ? { subscriptionType } : {})
  }
}

function toTitleCaseWords(value: string): string {
  const parts: Array<string> = []
  for (const part of value.split(/[\s_-]+/g)) {
    if (part.length > 0) {
      parts.push(part[0]!.toUpperCase() + part.slice(1).toLowerCase())
    }
  }
  return parts.join(' ')
}

function claudeSubscriptionLabel(subscriptionType: string | undefined): string | undefined {
  const normalized = subscriptionType?.toLowerCase().replace(/[\s_-]+/g, '')
  if (!normalized) return undefined

  switch (normalized) {
    case 'claudemaxsubscription':
      return 'Max'
    case 'claudemax5xsubscription':
      return 'Max 5x'
    case 'claudemax20xsubscription':
      return 'Max 20x'
    case 'claudeenterprisesubscription':
      return 'Enterprise'
    case 'claudeteamsubscription':
      return 'Team'
    case 'claudeprosubscription':
      return 'Pro'
    case 'claudefreesubscription':
      return 'Free'
    case 'max':
    case 'maxplan':
      return 'Max'
    case 'max5':
      return 'Max 5x'
    case 'max20':
      return 'Max 20x'
    case 'enterprise':
      return 'Enterprise'
    case 'team':
      return 'Team'
    case 'pro':
      return 'Pro'
    case 'free':
      return 'Free'
    default:
      return toTitleCaseWords(subscriptionType!)
  }
}

function normalizeClaudeAuthMethod(authMethod: string | undefined): string | undefined {
  const normalized = authMethod?.toLowerCase().replace(/[\s_-]+/g, '')
  if (!normalized) return undefined
  if (
    normalized === 'apikey' ||
    normalized === 'anthropicapikey' ||
    normalized === 'anthropicauthtoken'
  ) {
    return 'apiKey'
  }
  return undefined
}

function formatClaudeSubscriptionAuthLabel(subscriptionType: string): string {
  const subscriptionLabel =
    claudeSubscriptionLabel(subscriptionType) ?? toTitleCaseWords(subscriptionType)
  const normalized = subscriptionLabel.toLowerCase().replace(/[\s_-]+/g, '')

  if (normalized.startsWith('claude') && normalized.endsWith('subscription')) {
    return subscriptionLabel
  }
  if (normalized.startsWith('claude')) {
    return `${subscriptionLabel} Subscription`
  }
  if (normalized.endsWith('subscription')) {
    return `Claude ${subscriptionLabel}`
  }
  return `Claude ${subscriptionLabel} Subscription`
}

/** Display label for the signed-in account: API key, plan, or third-party provider. */
export function claudeAuthLabel(status: ClaudeAuthStatus): string | undefined {
  if (normalizeClaudeAuthMethod(status.authMethod) === 'apiKey') return 'Claude API Key'
  if (status.subscriptionType) return formatClaudeSubscriptionAuthLabel(status.subscriptionType)
  if (status.apiProvider === 'bedrock') return 'Amazon Bedrock'
  return undefined
}

/**
 * A third-party backend (Bedrock, Vertex) keeps its credentials with the cloud
 * provider, so the CLI's own login flag says nothing about it.
 */
function isClaudeAuthenticated(status: ClaudeAuthStatus): boolean {
  if (status.apiProvider !== undefined && status.apiProvider !== 'firstParty') return true
  return status.loggedIn
}

export interface ClaudeProbeOptions {
  readonly runCommand?: RunCommand
  readonly binaryPath?: string
  readonly env?: NodeJS.ProcessEnv
  readonly now?: () => Date
}

export async function checkClaudeProviderStatus(
  options: ClaudeProbeOptions = {}
): Promise<ServerProvider> {
  const run = options.runCommand ?? runCommand
  const binaryPath = options.binaryPath ?? 'claude'
  const env = options.env ?? process.env
  const checkedAt = (options.now ?? (() => new Date()))().toISOString()
  const snapshot = (
    probe: Pick<ServerProvider, 'installed' | 'version' | 'status' | 'auth' | 'message'>
  ): ServerProvider => ({
    provider: 'claudeAgent',
    displayName: DISPLAY_NAME,
    ...probe,
    checkedAt
  })

  let versionOutput
  try {
    versionOutput = await run(binaryPath, ['--version'], {
      timeoutMs: CLAUDE_VERSION_TIMEOUT_MS,
      env
    })
  } catch (error) {
    if (error instanceof CommandTimeoutError) {
      return snapshot({
        installed: true,
        version: null,
        status: 'error',
        auth: { status: 'unknown' },
        message: 'Claude Code CLI is installed but failed to run. Timed out while running command.'
      })
    }
    const missing = isCommandMissingError(error)
    return snapshot({
      installed: !missing,
      version: null,
      status: 'error',
      auth: { status: 'unknown' },
      message: missing
        ? `Claude Code CLI (\`${binaryPath}\`) was not found on PATH.`
        : 'Failed to execute Claude Code CLI health check.'
    })
  }

  const version = parseGenericCliVersion(`${versionOutput.stdout}\n${versionOutput.stderr}`)
  if (versionOutput.code !== 0) {
    return snapshot({
      installed: true,
      version,
      status: 'error',
      auth: { status: 'unknown' },
      message: 'Claude Code CLI is installed but failed to run.'
    })
  }

  let authStatus: ClaudeAuthStatus | null = null
  try {
    const authOutput = await run(binaryPath, ['auth', 'status', '--json'], {
      timeoutMs: CLAUDE_AUTH_TIMEOUT_MS,
      env
    })
    authStatus = parseClaudeAuthStatus(authOutput.stdout)
  } catch {
    authStatus = null
  }

  if (!authStatus) {
    // Silence is not disproof: an older CLI or a slow keychain must not read as signed out.
    return snapshot({
      installed: true,
      version,
      status: 'warning',
      auth: { status: 'unknown' },
      message: 'Could not verify Claude Code authentication status.'
    })
  }

  if (!isClaudeAuthenticated(authStatus)) {
    return snapshot({
      installed: true,
      version,
      status: 'error',
      auth: { status: 'unauthenticated' },
      message: 'Claude Code is not authenticated. Run `claude auth login` and try again.'
    })
  }

  const label = claudeAuthLabel(authStatus)
  return snapshot({
    installed: true,
    version,
    status: 'ready',
    auth: { status: 'authenticated', ...(label ? { label } : {}) },
    message: null
  })
}
