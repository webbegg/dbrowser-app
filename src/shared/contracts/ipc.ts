/**
 * IPC contract shared by the main process, the preload script and the renderer.
 *
 * Channel names use the `desktop:` prefix and kebab-case, following the naming
 * convention of t3code's desktop IPC channels (MIT, see LICENSES/t3code-MIT.txt).
 */

export const IPC_CHANNELS = {
  getAppInfo: 'desktop:get-app-info'
} as const

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS]

export interface AppInfo {
  name: string
  version: string
  platform: NodeJS.Platform
  electronVersion: string
}

/**
 * API exposed to the renderer as `window.desktopBridge` by the preload script.
 */
export interface DesktopBridge {
  getAppInfo: () => Promise<AppInfo>
}
