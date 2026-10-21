import { describe, expect, it } from 'vitest'

import { agentRowView, serverRowView } from './agentToolsView'

describe('serverRowView', () => {
  it('shows the URL while running', () => {
    expect(
      serverRowView({ state: 'running', url: 'http://127.0.0.1:47123/mcp', port: 47123 })
    ).toEqual({
      tone: 'success',
      summary: 'Running on port 47123',
      detail: 'http://127.0.0.1:47123/mcp'
    })
  })

  it('shows starting, the error when failed, stopped, and an unread status', () => {
    expect(serverRowView({ state: 'starting' })).toMatchObject({
      tone: 'muted',
      summary: 'Starting…'
    })
    expect(serverRowView({ state: 'failed', error: 'EADDRINUSE' })).toEqual({
      tone: 'error',
      summary: 'Failed to start',
      detail: 'EADDRINUSE'
    })
    expect(serverRowView({ state: 'stopped' })).toMatchObject({ tone: 'muted', summary: 'Stopped' })
    expect(serverRowView(null)).toMatchObject({ tone: 'muted', summary: 'Checking…' })
  })
})

describe('agentRowView', () => {
  it('offers Register when the CLI has no dbrowser server', () => {
    expect(agentRowView({ agent: 'claude', state: 'not-registered' }, true)).toMatchObject({
      name: 'Claude Code',
      tone: 'muted',
      summary: 'Not registered',
      actions: ['register']
    })
  })

  it('offers Re-register and Remove for a registered or stale server', () => {
    expect(
      agentRowView(
        { agent: 'codex', state: 'registered', registeredUrl: 'http://127.0.0.1:1/mcp' },
        true
      )
    ).toMatchObject({
      name: 'Codex',
      tone: 'success',
      summary: 'Registered',
      actions: ['reregister', 'remove']
    })
    expect(
      agentRowView({ agent: 'claude', state: 'stale', detail: 'The token is out of date.' }, true)
    ).toMatchObject({
      tone: 'warning',
      summary: 'Out of date',
      detail: 'The token is out of date.',
      actions: ['reregister', 'remove']
    })
  })

  it('offers nothing when the CLI is missing, and only Remove when the CLI answer is unreadable', () => {
    expect(agentRowView({ agent: 'codex', state: 'not-detected' }, true)).toMatchObject({
      summary: 'Not detected',
      actions: []
    })
    expect(
      agentRowView({ agent: 'claude', state: 'error', detail: 'timed out' }, true)
    ).toMatchObject({
      tone: 'error',
      detail: 'timed out',
      actions: ['remove']
    })
  })

  it('cannot register while the server is not running, but can remove', () => {
    expect(agentRowView({ agent: 'claude', state: 'not-registered' }, false).actions).toEqual([])
    expect(agentRowView({ agent: 'claude', state: 'stale' }, false).actions).toEqual(['remove'])
  })

  it('shows a checking row before the first answer', () => {
    expect(agentRowView(undefined, true, 'codex')).toMatchObject({
      name: 'Codex',
      summary: 'Checking…',
      actions: []
    })
  })
})
