// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * IPC contract shared by the main process, the preload script and the renderer.
 *
 * Channel names use the `desktop:` prefix and kebab-case, following the naming
 * convention of the upstream desktop IPC channels.
 */

import type { FilesystemBrowseInput, FilesystemBrowseResult, PickFolderOptions } from './filesystem'
import type {
  AddProjectResult,
  CreateNewProjectInput,
  CreateNewProjectResult,
  Project
} from './project'
import type { ServerProvider } from './provider'
import type { ClientSettings } from './settings'

export const IPC_CHANNELS = {
  getAppInfo: 'desktop:get-app-info',
  setThemeSource: 'desktop:set-theme-source',
  getWindowFullscreenState: 'desktop:get-window-fullscreen-state',
  windowFullscreenStateChanged: 'desktop:window-fullscreen-state-changed',
  getClientSettings: 'desktop:get-client-settings',
  setOnboardingCompleted: 'desktop:set-onboarding-completed',
  getProviders: 'desktop:get-providers',
  refreshProviders: 'desktop:refresh-providers',
  listProjects: 'desktop:list-projects',
  addProject: 'desktop:add-project',
  createNewProject: 'desktop:create-new-project',
  removeProject: 'desktop:remove-project',
  openProject: 'desktop:open-project',
  revealProject: 'desktop:reveal-project',
  projectsChanged: 'desktop:projects-changed',
  browseFilesystem: 'desktop:browse-filesystem',
  pickFolder: 'desktop:pick-folder'
} as const

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS]

export interface AppInfo {
  name: string
  version: string
  platform: NodeJS.Platform
  electronVersion: string
}

/** Values accepted by Electron's `nativeTheme.themeSource`. */
export type ThemeSource = 'system' | 'light' | 'dark'

export function isThemeSource(value: unknown): value is ThemeSource {
  return value === 'system' || value === 'light' || value === 'dark'
}

/**
 * API exposed to the renderer as `window.desktopBridge` by the preload script.
 */
export interface DesktopBridge {
  getAppInfo: () => Promise<AppInfo>
  /** Syncs native UI (menus, dialogs, scrollbars) with the renderer's appearance mode. */
  setThemeSource: (source: ThemeSource) => Promise<void>
  /** Whether the window is in native fullscreen (macOS hides the traffic lights there). */
  getWindowFullscreenState: () => boolean
  /** Subscribes to fullscreen changes; returns the unsubscribe function. */
  onWindowFullscreenStateChange: (listener: (fullscreen: boolean) => void) => () => void
  /** Settings persisted by the main process in `<userData>/settings.json`. */
  getClientSettings: () => Promise<ClientSettings>
  /** Marks onboarding finished (`true`, stamps the current time) or resets it (`false`). */
  setOnboardingCompleted: (completed: boolean) => Promise<ClientSettings>
  /** Last provider snapshots; probes the providers that have none or were not installed. */
  getProviders: () => Promise<ServerProvider[]>
  /** Re-probes every provider. */
  refreshProviders: () => Promise<ServerProvider[]>
  /** Projects persisted in `<userData>/projects.json`, in the order they were added. */
  listProjects: () => Promise<Project[]>
  /**
   * Adds an existing folder as a project (`~` is expanded); a missing folder
   * rejects with "Folder does not exist". A folder that already is a project
   * resolves with that project and `created: false`.
   */
  addProject: (path: string) => Promise<AddProjectResult>
  /**
   * Creates `<parentPath>/<slug of name>` (suffixed `-2`, `-3`, ... when taken)
   * as a Git repository with a README and a first commit, and adds it. A
   * missing `git` or a failed commit still creates the project, with a warning.
   */
  createNewProject: (input: CreateNewProjectInput) => Promise<CreateNewProjectResult>
  /** Removes a project from the list; its folder is never touched. */
  removeProject: (projectId: string) => Promise<boolean>
  /** Marks a project opened; resolves `null` for an unknown id. */
  openProject: (projectId: string) => Promise<Project | null>
  /** Shows a project's folder in the OS file manager. */
  revealProject: (projectId: string) => Promise<void>
  /** Pushed after every project list change; returns the unsubscribe function. */
  onProjectsChanged: (listener: (projects: Project[]) => void) => () => void
  /** Lists the child directories of a typed path for the add-project folder browser. */
  browseFilesystem: (input: FilesystemBrowseInput) => Promise<FilesystemBrowseResult>
  /** Opens the native folder picker; resolves `null` when cancelled. */
  pickFolder: (options?: PickFolderOptions) => Promise<string | null>
}
