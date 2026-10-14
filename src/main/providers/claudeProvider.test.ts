import { describe, expect, it } from 'vitest'

import {
  checkClaudeProviderStatus,
  claudeAuthLabel,
  parseClaudeAuthStatus,
  parseGenericCliVersion
} from './claudeProvider'
import { CommandTimeoutError, type CommandOutput, type RunCommand } from './runCommand'

const NOW = new Date('2026-10-14T12:00:00.000Z')

// Shape observed from `claude auth status --json` (Claude Code 2.1.299); the
// identifying fields hold placeholders.
const LOGGED_IN_JSON = JSON.stringify({
  loggedIn: true,
  authMethod: 'claude.ai',
  apiProvider: 'firstParty',
  analyticsDisabled: false,
  projectsDirectory: '/Users/someone/.claude/projects',
  configDirectory: '/Users/someone/.claude',
  email: 'someone@example.com',
  orgId: '00000000-0000-0000-0000-000000000000',
  orgName: 'Example Org',
  subscriptionType: 'max'
})

const LOGGED_OUT_JSON = JSON.stringify({
  loggedIn: false,
  authMethod: 'none',
  apiProvider: 'firstParty',
  analyticsDisabled: false,
  projectsDirectory: '/tmp/empty/projects',
  configDirectory: '/tmp/empty'
})

type Step = CommandOutput | Error

function fakeRun(version: Step, auth?: Step): { run: RunCommand; calls: unknown[][] } {
  const calls: unknown[][] = []
  const run: RunCommand = async (command, args, options) => {
    calls.push([command, args, options.timeoutMs])
    const step = args[0] === '--version' ? version : auth
    if (step === undefined) throw new Error('unexpected command')
    if (step instanceof Error) throw step
    return step
  }
  return { run, calls }
}

const ok = (stdout: string, code = 0): CommandOutput => ({ code, stdout, stderr: '' })
const enoent = (): Error => Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' })

describe('parseGenericCliVersion', () => {
  it('reads the first semver in the output', () => {
    expect(parseGenericCliVersion('2.1.299 (Claude Code)')).toBe('2.1.299')
    expect(parseGenericCliVersion('opencode v2.0.3')).toBe('2.0.3')
    expect(parseGenericCliVersion('no version here')).toBeNull()
  })
})

describe('parseClaudeAuthStatus', () => {
  it('reads the logged-in fields it needs and drops identifying ones', () => {
    const status = parseClaudeAuthStatus(LOGGED_IN_JSON)
    expect(status).toEqual({
      loggedIn: true,
      authMethod: 'claude.ai',
      apiProvider: 'firstParty',
      subscriptionType: 'max'
    })
  })

  it('reads a logged-out status', () => {
    expect(parseClaudeAuthStatus(LOGGED_OUT_JSON)).toEqual({
      loggedIn: false,
      authMethod: 'none',
      apiProvider: 'firstParty'
    })
  })

  it.each(['', 'error: unknown command "auth"', '[]', '{"authMethod":"none"}'])(
    'returns null for output without a loggedIn flag: %j',
    (stdout) => {
      expect(parseClaudeAuthStatus(stdout)).toBeNull()
    }
  )
})

describe('claudeAuthLabel', () => {
  it.each([
    [{ loggedIn: true, subscriptionType: 'max' }, 'Claude Max Subscription'],
    [{ loggedIn: true, subscriptionType: 'pro' }, 'Claude Pro Subscription'],
    [{ loggedIn: true, subscriptionType: 'team' }, 'Claude Team Subscription'],
    [
      { loggedIn: true, subscriptionType: 'claude_max_20x_subscription' },
      'Claude Max 20x Subscription'
    ],
    [{ loggedIn: true, authMethod: 'api_key', subscriptionType: 'max' }, 'Claude API Key'],
    [{ loggedIn: true, apiProvider: 'bedrock' }, 'Amazon Bedrock'],
    [{ loggedIn: true, authMethod: 'claude.ai' }, undefined]
  ])('labels %j as %j', (status, label) => {
    expect(claudeAuthLabel(status)).toBe(label)
  })
})

describe('checkClaudeProviderStatus', () => {
  it('reports a ready, authenticated provider without identifying account data', async () => {
    const { run, calls } = fakeRun(ok('2.1.299 (Claude Code)\n'), ok(LOGGED_IN_JSON))

    const snapshot = await checkClaudeProviderStatus({ runCommand: run, now: () => NOW })

    expect(snapshot).toEqual({
      provider: 'claudeAgent',
      displayName: 'Claude Code',
      installed: true,
      version: '2.1.299',
      status: 'ready',
      auth: { status: 'authenticated', label: 'Claude Max Subscription' },
      message: null,
      checkedAt: NOW.toISOString()
    })
    expect(JSON.stringify(snapshot)).not.toMatch(/example|someone|0000/)
    expect(calls).toEqual([
      ['claude', ['--version'], 4000],
      ['claude', ['auth', 'status', '--json'], 10000]
    ])
  })

  it('reports a signed-out CLI from the JSON printed with exit code 1', async () => {
    const { run } = fakeRun(ok('2.1.299 (Claude Code)'), ok(LOGGED_OUT_JSON, 1))

    const snapshot = await checkClaudeProviderStatus({ runCommand: run, now: () => NOW })

    expect(snapshot).toMatchObject({
      installed: true,
      version: '2.1.299',
      status: 'error',
      auth: { status: 'unauthenticated' },
      message: 'Claude Code is not authenticated. Run `claude auth login` and try again.'
    })
  })

  it('treats a third-party API provider as authenticated', async () => {
    const { run } = fakeRun(
      ok('2.1.299'),
      ok(JSON.stringify({ loggedIn: false, authMethod: 'none', apiProvider: 'bedrock' }), 1)
    )

    const snapshot = await checkClaudeProviderStatus({ runCommand: run, now: () => NOW })

    expect(snapshot).toMatchObject({
      status: 'ready',
      auth: { status: 'authenticated', label: 'Amazon Bedrock' }
    })
  })

  it('reports a missing CLI as not installed', async () => {
    const { run, calls } = fakeRun(enoent())

    const snapshot = await checkClaudeProviderStatus({ runCommand: run, now: () => NOW })

    expect(snapshot).toEqual({
      provider: 'claudeAgent',
      displayName: 'Claude Code',
      installed: false,
      version: null,
      status: 'error',
      auth: { status: 'unknown' },
      message: 'Claude Code CLI (`claude`) was not found on PATH.',
      checkedAt: NOW.toISOString()
    })
    expect(calls).toHaveLength(1)
  })

  it('reports other spawn failures as installed but failing', async () => {
    const { run } = fakeRun(Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }))

    await expect(
      checkClaudeProviderStatus({ runCommand: run, now: () => NOW })
    ).resolves.toMatchObject({
      installed: true,
      status: 'error',
      message: 'Failed to execute Claude Code CLI health check.'
    })
  })

  it('reports a version probe timeout', async () => {
    const { run } = fakeRun(new CommandTimeoutError('claude', 4000))

    await expect(
      checkClaudeProviderStatus({ runCommand: run, now: () => NOW })
    ).resolves.toMatchObject({
      installed: true,
      status: 'error',
      message: 'Claude Code CLI is installed but failed to run. Timed out while running command.'
    })
  })

  it('reports a failing version command with the parsed version', async () => {
    const { run } = fakeRun({ code: 2, stdout: '', stderr: 'claude 2.0.1: broken install' })

    await expect(
      checkClaudeProviderStatus({ runCommand: run, now: () => NOW })
    ).resolves.toMatchObject({
      installed: true,
      version: '2.0.1',
      status: 'error',
      message: 'Claude Code CLI is installed but failed to run.'
    })
  })

  it.each([
    ['an older CLI without auth status', ok('error: unknown command', 1)],
    ['an auth status timeout', new CommandTimeoutError('claude', 10000)]
  ])('reports unknown authentication for %s', async (_label, auth) => {
    const { run } = fakeRun(ok('2.1.299'), auth)

    await expect(
      checkClaudeProviderStatus({ runCommand: run, now: () => NOW })
    ).resolves.toMatchObject({
      installed: true,
      version: '2.1.299',
      status: 'warning',
      auth: { status: 'unknown' },
      message: 'Could not verify Claude Code authentication status.'
    })
  })
})
