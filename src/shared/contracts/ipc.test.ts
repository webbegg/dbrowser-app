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
    expect(IPC_CHANNELS.terminalOpenAgent).toBe('desktop:terminal-open-agent')
    expect(IPC_CHANNELS.terminalWrite).toBe('desktop:terminal-write')
    expect(IPC_CHANNELS.terminalResize).toBe('desktop:terminal-resize')
    expect(IPC_CHANNELS.terminalClose).toBe('desktop:terminal-close')
    expect(IPC_CHANNELS.terminalList).toBe('desktop:terminal-list')
    expect(IPC_CHANNELS.terminalEvent).toBe('desktop:terminal-event')
  })

  it('exposes the preview network channels', () => {
    expect(IPC_CHANNELS.previewNetworkRead).toBe('desktop:preview-network-read')
    expect(IPC_CHANNELS.previewNetworkEntries).toBe('desktop:preview-network-entries')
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
    expect(IPC_CHANNELS.globalEnvGet).toBe('desktop:global-env-get')
    expect(IPC_CHANNELS.globalEnvSetSecret).toBe('desktop:global-env-set-secret')
    expect(IPC_CHANNELS.globalEnvDeleteSecret).toBe('desktop:global-env-delete-secret')
    expect(IPC_CHANNELS.globalEnvRevealSecret).toBe('desktop:global-env-reveal-secret')
  })

  it('exposes the preview channels', () => {
    expect(IPC_CHANNELS.previewRegisterWebview).toBe('desktop:preview-register-webview')
    expect(IPC_CHANNELS.previewGetState).toBe('desktop:preview-get-state')
    expect(IPC_CHANNELS.previewNavigate).toBe('desktop:preview-navigate')
    expect(IPC_CHANNELS.previewGoBack).toBe('desktop:preview-go-back')
    expect(IPC_CHANNELS.previewGoForward).toBe('desktop:preview-go-forward')
    expect(IPC_CHANNELS.previewRefresh).toBe('desktop:preview-refresh')
    expect(IPC_CHANNELS.previewHardReload).toBe('desktop:preview-hard-reload')
    expect(IPC_CHANNELS.previewZoomIn).toBe('desktop:preview-zoom-in')
    expect(IPC_CHANNELS.previewZoomOut).toBe('desktop:preview-zoom-out')
    expect(IPC_CHANNELS.previewResetZoom).toBe('desktop:preview-reset-zoom')
    expect(IPC_CHANNELS.previewOpenDevTools).toBe('desktop:preview-open-devtools')
    expect(IPC_CHANNELS.previewCopyScreenshot).toBe('desktop:preview-copy-screenshot')
    expect(IPC_CHANNELS.previewStateChange).toBe('desktop:preview-state-change')
    expect(IPC_CHANNELS.previewShortcut).toBe('desktop:preview-shortcut')
  })
})

describe('active workspace channels', () => {
  it('exposes get, preview, switch and the change push', () => {
    expect(IPC_CHANNELS.activeWorkspaceGet).toBe('desktop:active-workspace-get')
    expect(IPC_CHANNELS.activeWorkspacePreview).toBe('desktop:active-workspace-preview')
    expect(IPC_CHANNELS.activeWorkspaceSwitch).toBe('desktop:active-workspace-switch')
    expect(IPC_CHANNELS.activeWorkspaceChanged).toBe('desktop:active-workspace-changed')
  })
})

describe('MCP channels', () => {
  it('exposes the status and token channels', () => {
    expect(IPC_CHANNELS.mcpGetStatus).toBe('desktop:mcp-get-status')
    expect(IPC_CHANNELS.mcpRegenerateToken).toBe('desktop:mcp-regenerate-token')
    expect(Object.values(IPC_CHANNELS)).not.toContain('desktop:mcp-report-active-project')
  })

  it('exposes the agent driving push channel', () => {
    expect(IPC_CHANNELS.mcpDrivingChanged).toBe('desktop:mcp-driving-changed')
  })
})
