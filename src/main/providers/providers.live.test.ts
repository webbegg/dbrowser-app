/**
 * Live probe check against the CLIs installed on this machine. Skipped by
 * default; run with `DBROWSER_LIVE_PROBES=1 pnpm vitest run <this file>`.
 * The expectations describe the development machine this was written on
 * (Claude Code installed, Codex not installed). Read-only: it runs
 * `claude --version`, `claude auth status --json` and tries `codex app-server`.
 */
import { describe, expect, it } from 'vitest'

import { installShellEnvironment } from '../shell/shellEnvironment'
import { checkClaudeProviderStatus } from './claudeProvider'
import { checkCodexProviderStatus } from './codexProvider'

const live = process.env.DBROWSER_LIVE_PROBES === '1'

describe.skipIf(!live)('live provider probes', () => {
  it('detects Claude Code and reports Codex as not installed', async () => {
    const env = { ...process.env }
    await installShellEnvironment({ env, platform: process.platform })
    const previousPath = process.env.PATH
    process.env.PATH = env.PATH
    try {
      const [claude, codex] = await Promise.all([
        checkClaudeProviderStatus({ env }),
        checkCodexProviderStatus()
      ])
      console.info('claude', { ...claude, checkedAt: undefined })
      console.info('codex', { ...codex, checkedAt: undefined })

      expect(claude.installed).toBe(true)
      expect(claude.version).toMatch(/^\d+\.\d+\.\d+$/)
      expect(claude.auth.status).not.toBe('unknown')
      expect(JSON.stringify(claude)).not.toContain('@')

      expect(codex.installed).toBe(false)
      expect(codex.status).toBe('error')
    } finally {
      process.env.PATH = previousPath
    }
  }, 30_000)
})
