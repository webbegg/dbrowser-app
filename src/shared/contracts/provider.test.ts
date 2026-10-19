import { describe, expect, it } from 'vitest'

import { decodeProviderRefreshInput, resolveProviderSetupCommand } from './provider'

describe('resolveProviderSetupCommand', () => {
  it('installs with the official standalone installers, PowerShell on Windows', () => {
    expect(resolveProviderSetupCommand('claudeAgent', 'install', 'darwin')).toBe(
      'curl -fsSL https://claude.ai/install.sh | bash'
    )
    expect(resolveProviderSetupCommand('claudeAgent', 'install', 'linux')).toBe(
      'curl -fsSL https://claude.ai/install.sh | bash'
    )
    expect(resolveProviderSetupCommand('claudeAgent', 'install', 'win32')).toBe(
      'irm https://claude.ai/install.ps1 | iex'
    )
    expect(resolveProviderSetupCommand('codex', 'install', 'darwin')).toBe(
      'curl -fsSL https://chatgpt.com/codex/install.sh | sh'
    )
    expect(resolveProviderSetupCommand('codex', 'install', 'win32')).toBe(
      'irm https://chatgpt.com/codex/install.ps1 | iex'
    )
  })

  it('signs in with the default binary on every platform', () => {
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      expect(resolveProviderSetupCommand('claudeAgent', 'login', platform)).toBe(
        'claude auth login'
      )
      expect(resolveProviderSetupCommand('codex', 'login', platform)).toBe('codex login')
    }
  })
})

describe('decodeProviderRefreshInput', () => {
  it('accepts a known provider and drops anything else', () => {
    expect(decodeProviderRefreshInput({ provider: 'codex', extra: true })).toEqual({
      provider: 'codex'
    })
  })

  it('rejects unknown providers and malformed input', () => {
    expect(decodeProviderRefreshInput({ provider: 'gemini' })).toBeNull()
    expect(decodeProviderRefreshInput({})).toBeNull()
    expect(decodeProviderRefreshInput('codex')).toBeNull()
    expect(decodeProviderRefreshInput(null)).toBeNull()
  })
})
