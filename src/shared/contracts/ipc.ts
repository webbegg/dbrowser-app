// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * IPC contract shared by the main process, the preload script and the renderer.
 *
 * Channel names use the `desktop:` prefix and kebab-case, following the naming
 * convention of the upstream desktop IPC channels.
 */

import type {
  ActiveWorkspaceBusyReading,
  ActiveWorkspaceSnapshot,
  WorkspaceSwitchPreview,
  WorkspaceSwitchResult
} from './activeWorkspace'
import type { DevServerEvent, DevServerProjectInput, DevServerSnapshot } from './devServer'
import type { FilesystemBrowseInput, FilesystemBrowseResult, PickFolderOptions } from './filesystem'
import type { CurrentPullRequestInput, CurrentPullRequestResponse } from './currentPullRequest'
import type {
  LocalChangesInput,
  LocalChangesResponse,
  LocalGitStatusResponse,
  LocalFilePatchInput,
  LocalFilePatchResponse
} from './localChanges'
import type {
  ProjectFileInput,
  ProjectFileResponse,
  ProjectFilesInput,
  ProjectFilesResponse
} from './projectFiles'
import type { LocalServersSnapshot } from './localServers'
import type {
  McpAgentActionInput,
  McpAgentActionResult,
  McpAgentRegistration,
  McpDrivingSnapshot,
  McpServerStatus
} from './mcp'
import type {
  AddProjectResult,
  CreateNewProjectInput,
  CreateNewProjectResult,
  Project
} from './project'
import type { ProjectCloneSnapshot, ProjectCloneStartInput } from './projectClone'
import type {
  GlobalEnvSnapshot,
  GlobalSecretKeyInput,
  ProjectEnvProjectInput,
  ProjectEnvSnapshot,
  ProjectSecretKeyInput,
  SetGlobalSecretInput,
  SetProjectEnvFileValueInput,
  SetProjectEnvOverridesInput,
  SetProjectSecretInput
} from './projectEnv'
import type {
  PreviewNavigateInput,
  PreviewProjectInput,
  PreviewRegisterInput,
  PreviewScreenshotCopyResult,
  PreviewShortcutEvent,
  PreviewState
} from './preview'
import type { PreviewPickEvent } from './pick'
import type {
  PreviewConsoleBatch,
  PreviewConsoleRead,
  PreviewConsoleReadInput
} from './previewConsole'
import type {
  PreviewNetworkBatch,
  PreviewNetworkRead,
  PreviewNetworkReadInput
} from './previewNetwork'
import type { ProviderRefreshInput, ServerProvider } from './provider'
import type { PullRequestDetailInput, PullRequestDetailResponse } from './pullRequestDetail'
import type { PullRequestDiffInput, PullRequestDiffResponse } from './pullRequestDiff'
import type { PullRequestListInput, PullRequestListResponse } from './pullRequestList'
import type { PullRequestMergeInput, PullRequestMergeResponse } from './pullRequestMerge'
import type {
  PullRequestSubmitReviewInput,
  PullRequestSubmitReviewResponse
} from './pullRequestReview'
import type {
  PullRequestReplyToReviewThreadInput,
  PullRequestReviewThreadsInput,
  PullRequestReviewThreadsResponse,
  PullRequestReviewThreadWriteResponse,
  PullRequestSetReviewThreadResolvedInput
} from './pullRequestReviewThreads'
import type {
  PullRequestSetFilesViewedInput,
  PullRequestSetFilesViewedResponse,
  PullRequestViewedFilesInput,
  PullRequestViewedFilesResponse
} from './pullRequestViewed'
import type { ClientSettings } from './settings'
import type { GitHubAuthStatus } from './sourceControl'
import type {
  TerminalCloseInput,
  TerminalEvent,
  TerminalListInput,
  AgentTerminalOpenInput,
  SetupTerminalOpenInput,
  TerminalOpenInput,
  TerminalResizeInput,
  TerminalSnapshot,
  TerminalSummary,
  TerminalWriteInput
} from './terminal'

export const IPC_CHANNELS = {
  getAppInfo: 'desktop:get-app-info',
  setThemeSource: 'desktop:set-theme-source',
  getWindowFullscreenState: 'desktop:get-window-fullscreen-state',
  windowFullscreenStateChanged: 'desktop:window-fullscreen-state-changed',
  getClientSettings: 'desktop:get-client-settings',
  setOnboardingCompleted: 'desktop:set-onboarding-completed',
  getProviders: 'desktop:get-providers',
  refreshProviders: 'desktop:refresh-providers',
  refreshProvider: 'desktop:refresh-provider',
  listProjects: 'desktop:list-projects',
  addProject: 'desktop:add-project',
  createNewProject: 'desktop:create-new-project',
  removeProject: 'desktop:remove-project',
  openProject: 'desktop:open-project',
  revealProject: 'desktop:reveal-project',
  projectsChanged: 'desktop:projects-changed',
  activeWorkspaceGet: 'desktop:active-workspace-get',
  activeWorkspaceBusy: 'desktop:active-workspace-busy',
  activeWorkspacePreview: 'desktop:active-workspace-preview',
  activeWorkspaceSwitch: 'desktop:active-workspace-switch',
  activeWorkspaceChanged: 'desktop:active-workspace-changed',
  activeWorkspaceReviewReport: 'desktop:active-workspace-review-report',
  activeWorkspaceReviewClosed: 'desktop:active-workspace-review-closed',
  startProjectClone: 'desktop:start-project-clone',
  cancelProjectClone: 'desktop:cancel-project-clone',
  retryProjectClone: 'desktop:retry-project-clone',
  dismissProjectClone: 'desktop:dismiss-project-clone',
  listProjectClones: 'desktop:list-project-clones',
  projectClonesChanged: 'desktop:project-clones-changed',
  browseFilesystem: 'desktop:browse-filesystem',
  pickFolder: 'desktop:pick-folder',
  getGitHubAuthStatus: 'desktop:get-github-auth-status',
  setGitHubToken: 'desktop:set-github-token',
  clearGitHubToken: 'desktop:clear-github-token',
  listPullRequests: 'desktop:list-pull-requests',
  refreshPullRequests: 'desktop:refresh-pull-requests',
  openPullRequestUrl: 'desktop:open-pull-request-url',
  getPullRequestDetail: 'desktop:get-pull-request-detail',
  getPullRequestDiff: 'desktop:get-pull-request-diff',
  getPullRequestViewedFiles: 'desktop:get-pull-request-viewed-files',
  setPullRequestFilesViewed: 'desktop:set-pull-request-files-viewed',
  getPullRequestReviewThreads: 'desktop:get-pull-request-review-threads',
  // The right panel's pull request header (`currentPullRequest.ts`).
  getCurrentPullRequest: 'desktop:get-current-pull-request',
  replyToPullRequestReviewThread: 'desktop:reply-to-pull-request-review-thread',
  setPullRequestReviewThreadResolved: 'desktop:set-pull-request-review-thread-resolved',
  submitPullRequestReview: 'desktop:submit-pull-request-review',
  // The right panel header's Merge button (`pullRequestMerge.ts`).
  mergePullRequest: 'desktop:merge-pull-request',
  terminalOpen: 'desktop:terminal-open',
  terminalOpenSetup: 'desktop:terminal-open-setup',
  terminalOpenAgent: 'desktop:terminal-open-agent',
  terminalWrite: 'desktop:terminal-write',
  terminalResize: 'desktop:terminal-resize',
  terminalClose: 'desktop:terminal-close',
  terminalList: 'desktop:terminal-list',
  terminalEvent: 'desktop:terminal-event',
  devServerGet: 'desktop:dev-server-get',
  devServerTrust: 'desktop:dev-server-trust',
  devServerStart: 'desktop:dev-server-start',
  devServerStop: 'desktop:dev-server-stop',
  devServerEvent: 'desktop:dev-server-event',
  // The right panel's Changes tab (`localChanges.ts`).
  getLocalChanges: 'desktop:get-local-changes',
  // The right panel's Checks tab: uncommitted files and unpushed commits.
  getLocalGitStatus: 'desktop:get-local-git-status',
  getLocalFilePatch: 'desktop:get-local-file-patch',
  // The right panel's All files tab (`projectFiles.ts`).
  listProjectFiles: 'desktop:list-project-files',
  readProjectFile: 'desktop:read-project-file',
  projectEnvGet: 'desktop:project-env-get',
  projectEnvSetFileValue: 'desktop:project-env-set-file-value',
  projectEnvSetOverrides: 'desktop:project-env-set-overrides',
  projectEnvSetSecret: 'desktop:project-env-set-secret',
  projectEnvDeleteSecret: 'desktop:project-env-delete-secret',
  projectEnvRevealSecret: 'desktop:project-env-reveal-secret',
  globalEnvGet: 'desktop:global-env-get',
  globalEnvSetSecret: 'desktop:global-env-set-secret',
  globalEnvDeleteSecret: 'desktop:global-env-delete-secret',
  globalEnvRevealSecret: 'desktop:global-env-reveal-secret',
  previewRegisterWebview: 'desktop:preview-register-webview',
  previewGetState: 'desktop:preview-get-state',
  previewPartition: 'desktop:preview-partition',
  previewNavigate: 'desktop:preview-navigate',
  previewGoBack: 'desktop:preview-go-back',
  previewGoForward: 'desktop:preview-go-forward',
  previewRefresh: 'desktop:preview-refresh',
  previewHardReload: 'desktop:preview-hard-reload',
  previewZoomIn: 'desktop:preview-zoom-in',
  previewZoomOut: 'desktop:preview-zoom-out',
  previewResetZoom: 'desktop:preview-reset-zoom',
  previewOpenDevTools: 'desktop:preview-open-devtools',
  previewCopyScreenshot: 'desktop:preview-copy-screenshot',
  previewPickStart: 'desktop:preview-pick-start',
  previewPickCancel: 'desktop:preview-pick-cancel',
  previewPickEvent: 'desktop:preview-pick-event',
  previewStateChange: 'desktop:preview-state-change',
  previewShortcut: 'desktop:preview-shortcut',
  // The Console tab (`previewConsole.ts`).
  previewConsoleRead: 'desktop:preview-console-read',
  previewConsoleEntries: 'desktop:preview-console-entries',
  // The network log of each project's browser (`previewNetwork.ts`).
  previewNetworkRead: 'desktop:preview-network-read',
  previewNetworkEntries: 'desktop:preview-network-entries',
  localServersRetain: 'desktop:local-servers-retain',
  localServersRelease: 'desktop:local-servers-release',
  localServersChanged: 'desktop:local-servers-changed',
  mcpGetStatus: 'desktop:mcp-get-status',
  mcpRegenerateToken: 'desktop:mcp-regenerate-token',
  mcpDrivingChanged: 'desktop:mcp-driving-changed',
  mcpAgentStatus: 'desktop:mcp-agent-status',
  mcpAgentAction: 'desktop:mcp-agent-action'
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
  /**
   * Re-probes one provider with a probe that starts after the call (one
   * already in flight is waited out, not shared), e.g. after its setup shell
   * closed.
   */
  refreshProvider: (input: ProviderRefreshInput) => Promise<ServerProvider>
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
  /** The active workspace: the one project dbrowser runs (`null` for none). */
  getActiveWorkspace: () => Promise<ActiveWorkspaceSnapshot>
  /** The busy work the active workspace runs now; stops nothing. */
  getActiveWorkspaceBusy: () => Promise<ActiveWorkspaceBusyReading>
  /** What switching to a project (or to none) would stop, and whether to ask first. */
  previewWorkspaceSwitch: (projectId: string | null) => Promise<WorkspaceSwitchPreview>
  /**
   * Stops everything the active workspace runs and makes `projectId` active
   * (`null` for none). Failed teardown steps are reported, never thrown.
   */
  switchWorkspace: (projectId: string | null) => Promise<WorkspaceSwitchResult>
  /** Pushed after every active workspace change; malformed pushes are dropped. */
  onActiveWorkspaceChange: (listener: (snapshot: ActiveWorkspaceSnapshot) => void) => () => void
  /**
   * Tells main the workspace whose pull request review this window holds
   * unsent (`null` for none), so a switch lists the review as closing.
   */
  reportWorkspaceReview: (projectId: string | null) => void
  /** Pushed when a switch closes a workspace's review; malformed pushes are dropped. */
  onWorkspaceReviewClosed: (listener: (projectId: string) => void) => () => void
  /**
   * Validates a Git URL and its destination (`<parentPath>/<repo>`, which must
   * not exist or be an empty directory) and starts cloning in the background;
   * rejects before cloning when either is unusable. The project is added once
   * the clone succeeds (the snapshot's `projectId`).
   */
  startProjectClone: (input: ProjectCloneStartInput) => Promise<ProjectCloneSnapshot>
  /** Ends a running clone and removes its partial checkout; `false` when not running. */
  cancelProjectClone: (cloneId: string) => Promise<boolean>
  /** Re-runs a failed or cancelled clone with the same request; `false` otherwise. */
  retryProjectClone: (cloneId: string) => Promise<boolean>
  /** Forgets a clone that is not running; `false` otherwise. */
  dismissProjectClone: (cloneId: string) => Promise<boolean>
  /** Every tracked clone (running, recently done, failed or cancelled). */
  listProjectClones: () => Promise<ProjectCloneSnapshot[]>
  /** Pushed after every clone change (progress is throttled); returns the unsubscribe function. */
  onProjectClonesChanged: (listener: (clones: ProjectCloneSnapshot[]) => void) => () => void
  /** Lists the child directories of a typed path for the add-project folder browser. */
  browseFilesystem: (input: FilesystemBrowseInput) => Promise<FilesystemBrowseResult>
  /** Opens the native folder picker; resolves `null` when cancelled. */
  pickFolder: (options?: PickFolderOptions) => Promise<string | null>
  /**
   * Where the GitHub credential comes from (Settings, `GH_TOKEN` /
   * `GITHUB_TOKEN`, `gh auth token`) and whose account it is. Never the token.
   */
  getGitHubAuthStatus: () => Promise<GitHubAuthStatus>
  /**
   * Saves a GitHub token encrypted with the OS keychain (`safeStorage`);
   * rejects when the OS offers no encryption. Resolves with the new status.
   */
  setGitHubToken: (token: string) => Promise<GitHubAuthStatus>
  /** Removes the token saved in Settings; the environment and `gh` still apply. */
  clearGitHubToken: () => Promise<GitHubAuthStatus>
  /**
   * Pull requests across every project's GitHub repository, from one search
   * per hundred repositories. Answers within 30 s are served from a cache.
   */
  listPullRequests: (input: PullRequestListInput) => Promise<PullRequestListResponse>
  /** The same read, bypassing the cache. */
  refreshPullRequests: (input: PullRequestListInput) => Promise<PullRequestListResponse>
  /** Opens a pull request in the default browser; only `https://github.com/` URLs. */
  openPullRequestUrl: (url: string) => Promise<void>
  /**
   * One pull request in full (body, SHAs, reviewers, checks) from the
   * project's GitHub repository; answers within 30 s come from a cache unless
   * `refresh` is set.
   */
  getPullRequestDetail: (input: PullRequestDetailInput) => Promise<PullRequestDetailResponse>
  /**
   * One pull request's changes, file by file: the unified diff, or GitHub's
   * paged file list when the diff is too large. Same input, cache and errors
   * as `getPullRequestDetail`, plus `too_large`.
   */
  getPullRequestDiff: (input: PullRequestDiffInput) => Promise<PullRequestDiffResponse>
  /**
   * Which files of a pull request the reader marked viewed on GitHub, with
   * the head they were read at. Same input and cache as `getPullRequestDetail`.
   */
  getPullRequestViewedFiles: (
    input: PullRequestViewedFilesInput
  ) => Promise<PullRequestViewedFilesResponse>
  /**
   * Marks (or unmarks) up to 100 files as viewed on GitHub, at the head the
   * reader saw: a pull request that moved since answers `stale`, a token that
   * may not write answers `forbidden`.
   */
  setPullRequestFilesViewed: (
    input: PullRequestSetFilesViewedInput
  ) => Promise<PullRequestSetFilesViewedResponse>
  /**
   * The review conversations of a pull request with their first comments.
   * Same input and cache as `getPullRequestDetail`.
   */
  getPullRequestReviewThreads: (
    input: PullRequestReviewThreadsInput
  ) => Promise<PullRequestReviewThreadsResponse>
  /**
   * The project's checked-out branch and the pull request whose head it is,
   * read in full, or a typed error (not a repository, no GitHub remote, not
   * signed in). Main resolves the project's folder; the renderer never sends
   * a path. `refresh` skips the short caches.
   */
  getCurrentPullRequest: (input: CurrentPullRequestInput) => Promise<CurrentPullRequestResponse>
  /**
   * Replies to one conversation of the pull request; a token that may not
   * write answers `forbidden`.
   */
  replyToPullRequestReviewThread: (
    input: PullRequestReplyToReviewThreadInput
  ) => Promise<PullRequestReviewThreadWriteResponse>
  /** Resolves one conversation, or opens it again; `forbidden` as for a reply. */
  setPullRequestReviewThreadResolved: (
    input: PullRequestSetReviewThreadResolvedInput
  ) => Promise<PullRequestReviewThreadWriteResponse>
  /**
   * Sends one review whole (verdict, summary, inline comments) at the head
   * the reader saw: a pull request that moved since answers `stale`, a token
   * that may not write answers `forbidden`.
   */
  submitPullRequestReview: (
    input: PullRequestSubmitReviewInput
  ) => Promise<PullRequestSubmitReviewResponse>
  /**
   * Squash-merges the pull request at the head the reader saw. A refusal
   * (branch protection, conflicts, a head that moved) answers `refused` with
   * GitHub's reason; a token that may not write answers `forbidden`.
   */
  mergePullRequest: (input: PullRequestMergeInput) => Promise<PullRequestMergeResponse>
  /**
   * Opens a shell in the project's folder, or re-attaches to `terminalId`
   * when that session exists (no new shell; it is resized to `cols`/`rows`
   * and its snapshot carries the retained output). Rejects for an unknown
   * project, a terminal of another project, or a shell that fails to start.
   */
  openTerminal: (input: TerminalOpenInput) => Promise<TerminalSnapshot>
  /**
   * Opens the provider's setup shell (`setupTerminalId(provider)`) in the
   * user's home folder and types the action's vendor command at its prompt
   * without Enter, or re-attaches to the one already running (nothing typed
   * again). Main picks the command, shell and environment. The session then
   * works like any terminal: write, resize and close by its id.
   */
  openSetupTerminal: (input: SetupTerminalOpenInput) => Promise<TerminalSnapshot>
  /**
   * Opens the agent shell (`CLAUDE_AGENT_TERMINAL_ID`) in the active
   * workspace's folder with Claude started at its prompt, or re-attaches to
   * the one already running there. Rejects for any other workspace. The
   * session then works like any terminal: write, resize and close by its id.
   */
  openAgentTerminal: (input: AgentTerminalOpenInput) => Promise<TerminalSnapshot>
  /**
   * Types into a running terminal. Fire-and-forget (keystrokes are the hot
   * path): malformed input and unknown or exited terminals are ignored.
   */
  writeTerminal: (input: TerminalWriteInput) => void
  /** Resizes a running terminal; fire-and-forget like `writeTerminal`. */
  resizeTerminal: (input: TerminalResizeInput) => void
  /**
   * Ends a terminal (SIGHUP, then SIGKILL after a second) and forgets it,
   * history included; resolves `false` for an unknown terminal and for a dev
   * server's terminal (a `dev-` id), which only its dev server ends.
   */
  closeTerminal: (input: TerminalCloseInput) => Promise<boolean>
  /**
   * A project's terminals in creation order, without their history (open one
   * to get it). Exited terminals stay listed until they are closed.
   */
  listTerminals: (input: TerminalListInput) => Promise<TerminalSummary[]>
  /** Output, exit and error events of every terminal; returns the unsubscribe function. */
  onTerminalEvent: (listener: (event: TerminalEvent) => void) => () => void
  /**
   * How the project's dev server runs (the exact commands), whether the
   * project is trusted, and its state. Rejects for an unknown project.
   */
  getDevServer: (input: DevServerProjectInput) => Promise<DevServerSnapshot>
  /** Allows running the project's install and dev commands, remembered across launches. */
  trustDevServer: (input: DevServerProjectInput) => Promise<DevServerSnapshot>
  /**
   * Installs when `node_modules` is missing, then starts the dev script;
   * the output streams to the snapshot's `terminalId`. Rejects for a project
   * that cannot run or is not trusted.
   */
  startDevServer: (input: DevServerProjectInput) => Promise<DevServerSnapshot>
  /** Stops the dev server's whole process tree. */
  stopDevServer: (input: DevServerProjectInput) => Promise<DevServerSnapshot>
  /** State changes of every project's dev server; returns the unsubscribe function. */
  onDevServerEvent: (listener: (event: DevServerEvent) => void) => () => void
  /**
   * The files the project changed against the merge-base of `HEAD` and the
   * default branch (committed, uncommitted and untracked), or a typed error.
   * Main resolves the project's folder; the renderer never sends a path.
   */
  getLocalChanges: (input: LocalChangesInput) => Promise<LocalChangesResponse>
  /**
   * How many files in the project's folder have uncommitted changes and how
   * many commits on its branch no remote has yet, or a typed error.
   */
  getLocalGitStatus: (input: LocalChangesInput) => Promise<LocalGitStatusResponse>
  /** The project's files (tracked plus untracked, not ignored), or a typed error. */
  listProjectFiles: (input: ProjectFilesInput) => Promise<ProjectFilesResponse>
  /**
   * One project file's contents, read only. Main refuses a path that leads
   * outside the project's folder (`..`, absolute, or through a symbolic link).
   */
  readProjectFile: (input: ProjectFileInput) => Promise<ProjectFileResponse>
  /**
   * One changed file's unified diff against the same base, in the pull
   * request diff's patch shape, read when the panel opens the file. Main
   * answers only for a path its own listing names.
   */
  getLocalFilePatch: (input: LocalFilePatchInput) => Promise<LocalFilePatchResponse>
  /**
   * The project's `.env*` files (root folder only, with whether git ignores
   * them), its app overrides, and its secrets' keys (never their values).
   * Rejects for an unknown project.
   */
  getProjectEnv: (input: ProjectEnvProjectInput) => Promise<ProjectEnvSnapshot>
  /**
   * Sets one key in one `.env*` file (created when missing), or removes the
   * key with `value: null`; only that key's line is rewritten. Rejects for a
   * link or a file too large to edit.
   */
  setProjectEnvFileValue: (input: SetProjectEnvFileValueInput) => Promise<ProjectEnvSnapshot>
  /**
   * Replaces the project's app overrides, injected into its terminals and
   * dev server at their next start (they win over `.env*` values).
   */
  setProjectEnvOverrides: (input: SetProjectEnvOverridesInput) => Promise<ProjectEnvSnapshot>
  /**
   * Saves a secret encrypted with the OS keychain (`safeStorage`), injected
   * like an override and winning over one with the same key. Rejects when
   * the OS offers no encryption.
   */
  setProjectSecret: (input: SetProjectSecretInput) => Promise<ProjectEnvSnapshot>
  deleteProjectSecret: (input: ProjectSecretKeyInput) => Promise<ProjectEnvSnapshot>
  /** One secret's value, on explicit request; `null` when there is no such secret. */
  revealProjectSecret: (input: ProjectSecretKeyInput) => Promise<string | null>
  /** The global secrets' keys (never their values), set in Settings for every project. */
  getGlobalEnv: () => Promise<GlobalEnvSnapshot>
  /**
   * Saves a global secret encrypted with the OS keychain, injected into every
   * project's new terminals and dev server; a project override or secret with
   * the same key wins. Rejects when the OS offers no encryption.
   */
  setGlobalSecret: (input: SetGlobalSecretInput) => Promise<GlobalEnvSnapshot>
  deleteGlobalSecret: (input: GlobalSecretKeyInput) => Promise<GlobalEnvSnapshot>
  /** One global secret's value, on explicit request; `null` when there is no such secret. */
  revealGlobalSecret: (input: GlobalSecretKeyInput) => Promise<string | null>
  /**
   * Registers the project's `<webview>` (`webview.getWebContentsId()`, once
   * it attached). Main accepts only a live guest of this window on the
   * project's own partition, replacing the project's previous guest, and
   * resolves with its state. Rejects for anything else.
   */
  registerPreview: (input: PreviewRegisterInput) => Promise<PreviewState>
  /** The project's browser state; `attached: false` without a registered guest. */
  getPreviewState: (input: PreviewProjectInput) => Promise<PreviewState>
  /**
   * The partition main minted for the project's `<webview>`
   * (`persist:dbrowser-preview-<16 hex>`). Rejects for an unknown project.
   */
  getPreviewPartition: (input: PreviewProjectInput) => Promise<string>
  /**
   * Loads an absolute http(s) URL in the project's guest (the current URL is
   * reloaded). Rejects for any other URL or without a registered guest; a
   * load that fails is pushed as the state's `failure`, not rejected.
   */
  navigatePreview: (input: PreviewNavigateInput) => Promise<PreviewState>
  goBackPreview: (input: PreviewProjectInput) => Promise<PreviewState>
  goForwardPreview: (input: PreviewProjectInput) => Promise<PreviewState>
  reloadPreview: (input: PreviewProjectInput) => Promise<PreviewState>
  /** Reloads bypassing the cache. */
  hardReloadPreview: (input: PreviewProjectInput) => Promise<PreviewState>
  /** Zoom is the project's (kept without a guest, applied to every guest). */
  zoomInPreview: (input: PreviewProjectInput) => Promise<PreviewState>
  zoomOutPreview: (input: PreviewProjectInput) => Promise<PreviewState>
  resetPreviewZoom: (input: PreviewProjectInput) => Promise<PreviewState>
  /** Opens the guest's DevTools in their own window, or focuses them. */
  openPreviewDevTools: (input: PreviewProjectInput) => Promise<PreviewState>
  /**
   * Captures the project's page (without the debugger, so it works while
   * DevTools are open) and writes the image to the clipboard. Resolves with
   * the image size, or why nothing was copied; rejects only for malformed
   * input.
   */
  copyPreviewScreenshot: (input: PreviewProjectInput) => Promise<PreviewScreenshotCopyResult>
  /**
   * Starts picking an element in the project's page: the user hovers and
   * clicks one (Escape cancels). Resolves once the page shows the picker;
   * rejects when the project's page is not open or does not answer. The
   * outcome arrives on `onPreviewPick`.
   */
  startPreviewPick: (input: PreviewProjectInput) => Promise<void>
  /** Stops the project's pick; resolves false when none was active. */
  cancelPreviewPick: (input: PreviewProjectInput) => Promise<boolean>
  /**
   * Pick progress for every project (picking, picked with a description and
   * whether it reached the clipboard, cancelled); returns the unsubscribe
   * function. Payloads are decoded by the listener.
   */
  onPreviewPick: (listener: (event: PreviewPickEvent) => void) => () => void
  /** Every project's browser state changes; returns the unsubscribe function. */
  onPreviewState: (listener: (state: PreviewState) => void) => () => void
  /**
   * App shortcuts pressed while a guest had the keyboard (the page never
   * sees them), as app commands; returns the unsubscribe function.
   */
  onPreviewShortcut: (listener: (event: PreviewShortcutEvent) => void) => () => void
  /**
   * The Console tab: the project's warnings and errors after `since` (0 for
   * every kept entry), from the log `preview_console` reads. Never changes it.
   */
  readPreviewConsole: (input: PreviewConsoleReadInput) => Promise<PreviewConsoleRead>
  /**
   * New warnings and errors of every project, batched by main; returns the
   * unsubscribe function. Malformed pushes are dropped.
   */
  onPreviewConsole: (listener: (batch: PreviewConsoleBatch) => void) => () => void
  /**
   * The project's network log after `since` (0 for every kept entry): the
   * entries, the cursor to read on, and how many were dropped because the log
   * was full. Credential headers arrive masked. Rejects for malformed input.
   */
  readPreviewNetwork: (input: PreviewNetworkReadInput) => Promise<PreviewNetworkRead>
  /**
   * Every project's new and updated network entries, in batches main sends
   * at most once per short interval per project; an entry with a known `seq`
   * replaces it. Malformed pushes are dropped. Returns the unsubscribe function.
   */
  onPreviewNetwork: (listener: (batch: PreviewNetworkBatch) => void) => () => void
  /**
   * Adds one retain of local server discovery for this window: main scans
   * the machine's loopback HTTP servers while any window retains it, and
   * pushes the list on `onLocalServers` (at once when it has a current one,
   * then on every change). Retains are counted per window and forgotten when
   * the window reloads or closes.
   */
  retainLocalServers: () => Promise<void>
  /** Removes one retain; polling stops when no window retains discovery. */
  releaseLocalServers: () => Promise<void>
  /** The discovered local servers, on every change; returns the unsubscribe function. */
  onLocalServers: (listener: (snapshot: LocalServersSnapshot) => void) => () => void
  /**
   * The MCP server agents connect to: starting, running (with its loopback
   * URL and port) or failed (with the error). Never the token.
   */
  getMcpServerStatus: () => Promise<McpServerStatus>
  /**
   * Replaces the server's bearer token (persisted in userData); agents
   * registered with the old one are refused until registered again.
   * Resolves with the status, never the token.
   */
  regenerateMcpToken: () => Promise<McpServerStatus>
  /**
   * The projects an agent is driving through the MCP tools (a Playwright
   * session is connected to their browser). The listener gets the latest
   * snapshot at once, then every change; malformed pushes are dropped.
   * Returns the unsubscribe function.
   */
  onAgentDriving: (listener: (snapshot: McpDrivingSnapshot) => void) => () => void
  /**
   * Whether Claude Code and Codex have dbrowser's MCP server registered, read
   * from their CLIs by main (detected, registered, stale). Never the token.
   */
  getMcpAgentRegistrations: () => Promise<McpAgentRegistration[]>
  /**
   * Registers, re-registers or removes dbrowser in one agent's CLI (main
   * runs it; the renderer names only the agent and the action). Resolves
   * with the agent's status after it and the error when it failed.
   */
  applyMcpAgentAction: (input: McpAgentActionInput) => Promise<McpAgentActionResult>
}
