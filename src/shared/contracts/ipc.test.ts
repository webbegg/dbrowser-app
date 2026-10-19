import { describe, expect, it } from 'vitest'

import { IPC_CHANNELS } from './ipc'

describe('IPC_CHANNELS', () => {
  const channels = Object.values(IPC_CHANNELS)

  it('defines at least one channel', () => {
    expect(channels.length).toBeGreaterThan(0)
  })

  it('prefixes every channel with "desktop:" and a kebab-case name', () => {
    for (const channel of channels) {
      expect(channel).toMatch(/^desktop:[a-z0-9]+(?:-[a-z0-9]+)*$/)
    }
  })

  it('assigns a unique channel name to every key', () => {
    expect(new Set(channels).size).toBe(channels.length)
  })

  it('exposes the app info channel', () => {
    expect(IPC_CHANNELS.getAppInfo).toBe('desktop:get-app-info')
  })

  it('exposes the settings and provider channels', () => {
    expect(IPC_CHANNELS.getClientSettings).toBe('desktop:get-client-settings')
    expect(IPC_CHANNELS.setOnboardingCompleted).toBe('desktop:set-onboarding-completed')
    expect(IPC_CHANNELS.getProviders).toBe('desktop:get-providers')
    expect(IPC_CHANNELS.refreshProviders).toBe('desktop:refresh-providers')
    expect(IPC_CHANNELS.refreshProvider).toBe('desktop:refresh-provider')
  })

  it('exposes the terminal channels', () => {
    expect(IPC_CHANNELS.terminalOpen).toBe('desktop:terminal-open')
    expect(IPC_CHANNELS.terminalOpenSetup).toBe('desktop:terminal-open-setup')
    expect(IPC_CHANNELS.terminalWrite).toBe('desktop:terminal-write')
    expect(IPC_CHANNELS.terminalResize).toBe('desktop:terminal-resize')
    expect(IPC_CHANNELS.terminalClose).toBe('desktop:terminal-close')
    expect(IPC_CHANNELS.terminalList).toBe('desktop:terminal-list')
    expect(IPC_CHANNELS.terminalEvent).toBe('desktop:terminal-event')
  })

  it('exposes the dev server channels', () => {
    expect(IPC_CHANNELS.devServerGet).toBe('desktop:dev-server-get')
    expect(IPC_CHANNELS.devServerTrust).toBe('desktop:dev-server-trust')
    expect(IPC_CHANNELS.devServerStart).toBe('desktop:dev-server-start')
    expect(IPC_CHANNELS.devServerStop).toBe('desktop:dev-server-stop')
    expect(IPC_CHANNELS.devServerEvent).toBe('desktop:dev-server-event')
  })

  it('exposes the project env channels', () => {
    expect(IPC_CHANNELS.projectEnvGet).toBe('desktop:project-env-get')
    expect(IPC_CHANNELS.projectEnvSetFileValue).toBe('desktop:project-env-set-file-value')
    expect(IPC_CHANNELS.projectEnvSetOverrides).toBe('desktop:project-env-set-overrides')
    expect(IPC_CHANNELS.projectEnvSetSecret).toBe('desktop:project-env-set-secret')
    expect(IPC_CHANNELS.projectEnvDeleteSecret).toBe('desktop:project-env-delete-secret')
    expect(IPC_CHANNELS.projectEnvRevealSecret).toBe('desktop:project-env-reveal-secret')
  })
})
