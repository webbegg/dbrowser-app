import { app, BrowserWindow, nativeTheme } from 'electron'
import {
  IPC_CHANNELS,
  decodeDevServerProjectInput,
  decodeLocalChangesInput,
  decodeLocalFilePatchInput,
  decodeMcpAgentActionInput,
  decodePreviewConsoleReadInput,
  decodePreviewNavigateInput,
  decodePreviewNetworkReadInput,
  decodePreviewProjectInput,
  decodePreviewRegisterInput,
  decodeGlobalSecretKeyInput,
  decodeProjectEnvProjectInput,
  decodeProjectSecretKeyInput,
  decodeSetGlobalSecretInput,
  decodeSetProjectEnvFileValueInput,
  decodeSetProjectEnvOverridesInput,
  decodeSetProjectSecretInput,
  decodePullRequestDetailInput,
  decodePullRequestListInput,
  decodePullRequestSetFilesViewedInput,
  decodeProviderRefreshInput,
  decodeAgentTerminalOpenInput,
  decodeSetupTerminalOpenInput,
  decodeTerminalCloseInput,
  decodeTerminalListInput,
  decodeTerminalOpenInput,
  decodeTerminalResizeInput,
  decodeTerminalWriteInput,
  decodeWorkspaceReviewReport,
  decodeWorkspaceTargetInput,
  isThemeSource,
  type ActiveWorkspaceBusyReading,
  type ActiveWorkspaceSnapshot,
  type AddProjectResult,
  type AppInfo,
  type ClientSettings,
  type CreateNewProjectInput,
  type CreateNewProjectResult,
  type DevServerProjectInput,
  type DevServerSnapshot,
  type LocalChangesResponse,
  type LocalGitStatusResponse,
  type LocalFilePatchResponse,
  type FilesystemBrowseInput,
  type FilesystemBrowseResult,
  type GitHubAuthStatus,
  type McpAgentActionResult,
  type McpAgentRegistration,
  type McpServerStatus,
  type PickFolderOptions,
  type PreviewConsoleRead,
  type PreviewNetworkRead,
  type PreviewScreenshotCopyResult,
  type PreviewState,
  type Project,
  type ProjectCloneSnapshot,
  type ProjectCloneStartInput,
  type GlobalEnvSnapshot,
  type ProjectEnvSnapshot,
  type PullRequestDetailResponse,
  type PullRequestDiffResponse,
  type PullRequestSetFilesViewedResponse,
  type PullRequestViewedFilesResponse,
  type PullRequestListResponse,
  type AgentTerminalOpenInput,
  type SetupTerminalOpenInput,
  type TerminalSnapshot,
  type TerminalSummary,
  type WorkspaceReviewClosed,
  type WorkspaceSwitchPreview,
  type WorkspaceSwitchResult
} from '@shared/contracts'
import {
  decodeCurrentPullRequestInput,
  type CurrentPullRequestResponse
} from '@shared/contracts/currentPullRequest'
import type { ServerProvider } from '@shared/contracts/provider'
import {
  decodePullRequestReplyToReviewThreadInput,
  decodePullRequestSetReviewThreadResolvedInput,
  type PullRequestReviewThreadsResponse,
  type PullRequestReviewThreadWriteResponse
} from '@shared/contracts/pullRequestReviewThreads'
import {
  decodePullRequestSubmitReviewInput,
  type PullRequestSubmitReviewResponse
} from '@shared/contracts/pullRequestReview'
import {
  decodePullRequestMergeInput,
  type PullRequestMergeResponse
} from '@shared/contracts/pullRequestMerge'
import {
  decodeProjectFileInput,
  decodeProjectFilesInput,
  type ProjectFileResponse,
  type ProjectFilesResponse
} from '@shared/contracts/projectFiles'

import type { AgentRegistrations } from '../mcp/agentRegistration'
import type { ProjectCloneTracker } from '../projects/clone/projectCloneTracker'
import type { ProjectService } from '../projects/projectService'
import type { ProviderRegistry } from '../providers/providerRegistry'
import type { SettingsStore } from '../settings/settingsStore'
import type { GitHubAuth } from '../sourceControl/github/gitHubAuth'
import type { CurrentPullRequestService } from '../sourceControl/currentPullRequestService'
import type { PullRequestService } from '../sourceControl/pullRequestService'
import { toAllowedGitHubUrl } from '../sourceControl/pullRequestUrl'
import type { DevServerService } from '../devServer/devServerService'
import type { LocalChangesService } from '../localChanges/localChangesService'
import type { ProjectFilesService } from '../localChanges/projectFilesService'
import type { ElementPicks } from '../preview/elementPick'
import type { GuestConsoles } from '../preview/guestConsoles'
import type { GuestNetwork } from '../preview/guestNetwork'
import type { LocalServerDiscovery } from '../preview/localServerDiscovery'
import type { PreviewService } from '../preview/previewService'
import type { ProjectEnvService } from '../projectEnv/projectEnvService'
import type { TerminalService } from '../terminal/terminalService'
import type { ActiveWorkspaceService } from '../workspace/activeWorkspaceService'
import type { WorkspaceReviews } from '../workspace/workspaceReviews'
import type { TrustedIpc } from './trustedIpc'

export interface IpcHandlerDependencies {
  /** Registers every handler; only dbrowser's own windows reach them (see `trustedIpc`). */
  readonly ipc: TrustedIpc
  readonly settingsStore: SettingsStore
  readonly providerRegistry: ProviderRegistry
  readonly projectService: ProjectService
  readonly projectCloneTracker: ProjectCloneTracker
  readonly browseFilesystem: (input: FilesystemBrowseInput) => Promise<FilesystemBrowseResult>
  /** Opens the native folder picker attached to `owner` (when given). */
  readonly pickFolder: (
    options: PickFolderOptions | undefined,
    owner: BrowserWindow | null
  ) => Promise<string | null>
  /** `shell.openPath`: resolves with an error message, or `''` on success. */
  readonly openPath: (path: string) => Promise<string>
  readonly gitHubAuth: GitHubAuth
  readonly pullRequests: Pick<
    PullRequestService,
    | 'list'
    | 'detail'
    | 'diff'
    | 'viewedFiles'
    | 'setFilesViewed'
    | 'reviewThreads'
    | 'replyToReviewThread'
    | 'setReviewThreadResolved'
    | 'submitReview'
    | 'merge'
  >
  /** The right panel header's lookup: the project's current branch and its pull request. */
  readonly currentPullRequest: Pick<CurrentPullRequestService, 'current'>
  /** `shell.openExternal`, only ever handed an allowlisted URL. */
  readonly openExternal: (url: string) => Promise<void>
  readonly terminals: Pick<TerminalService, 'open' | 'write' | 'resize' | 'close' | 'list'>
  /** Opens a provider's setup shell; main maps provider and action to the command. */
  readonly openSetupTerminal: (input: SetupTerminalOpenInput) => Promise<TerminalSnapshot>
  /** Opens the active workspace's agent shell; main checks the workspace and picks the command. */
  readonly openAgentTerminal: (input: AgentTerminalOpenInput) => Promise<TerminalSnapshot>
  readonly devServers: Pick<DevServerService, 'get' | 'trust' | 'start' | 'stop'>
  /** Git reads of a project's folder for the right panel (Changes, Checks); main resolves the folder. */
  readonly localChanges: Pick<LocalChangesService, 'changes' | 'filePatch' | 'status'>
  /** The All files tab's list and read-only file contents, confined to the project's folder. */
  readonly projectFiles: ProjectFilesService
  readonly preview: Pick<
    PreviewService,
    | 'register'
    | 'getState'
    | 'partition'
    | 'navigate'
    | 'goBack'
    | 'goForward'
    | 'reload'
    | 'hardReload'
    | 'zoomIn'
    | 'zoomOut'
    | 'resetZoom'
    | 'openDevTools'
  >
  /** Copies the project's page to the clipboard (the browser menu's "Copy screenshot"). */
  readonly copyPreviewScreenshot: (projectId: string) => Promise<PreviewScreenshotCopyResult>
  /** Element pick in a project's page (the browser toolbar's toggle). */
  readonly previewPick: Pick<ElementPicks, 'start' | 'cancel'>
  /** The console log `preview_console` reads, for the Console tab (read only). */
  readonly previewConsole: Pick<GuestConsoles, 'read'>
  /** Each project's network log (the Network tab's snapshot). */
  readonly previewNetwork: Pick<GuestNetwork, 'read'>
  readonly projectEnv: Pick<
    ProjectEnvService,
    | 'get'
    | 'setFileValue'
    | 'setOverrides'
    | 'setSecret'
    | 'deleteSecret'
    | 'revealSecret'
    | 'getGlobal'
    | 'setGlobalSecret'
    | 'deleteGlobalSecret'
    | 'revealGlobalSecret'
  >
  readonly localServers: Pick<LocalServerDiscovery, 'retain' | 'release' | 'drop'>
  /** The MCP server for agents; its token never leaves main. */
  readonly mcp: {
    readonly status: () => McpServerStatus
    readonly regenerateToken: () => Promise<McpServerStatus>
    /** The agents' registrations of the server; main runs their CLIs. */
    readonly agents: Pick<AgentRegistrations, 'status' | 'apply'>
  }
  /** The one project dbrowser runs at a time; only it changes the active workspace. */
  readonly workspace: ActiveWorkspaceService
  /** The pull request reviews the windows hold unsent; a switch closes the old workspace's. */
  readonly workspaceReviews: Pick<WorkspaceReviews, 'report' | 'forget' | 'subscribe'>
  readonly now?: () => Date
}

/** Decodes renderer input for an `invoke` handler; a malformed value rejects the call. */
function requireInput<T>(value: unknown, decode: (value: unknown) => T | null, label: string): T {
  const decoded = decode(value)
  if (decoded === null) throw new TypeError(`Invalid ${label}`)
  return decoded
}

function requireProjectId(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError('Invalid project id')
  }
  return value
}

function requireCloneId(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError('Invalid clone id')
  }
  return value
}

function decodeCloneStartInput(value: unknown): ProjectCloneStartInput {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid clone input')
  }
  const { remoteUrl, parentPath } = value as Record<string, unknown>
  if (typeof remoteUrl !== 'string' || typeof parentPath !== 'string') {
    throw new TypeError('Invalid clone input')
  }
  return { remoteUrl, parentPath }
}

function decodeBrowseInput(value: unknown): FilesystemBrowseInput {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid browse input')
  }
  const { partialPath, cwd } = value as Record<string, unknown>
  if (typeof partialPath !== 'string' || (cwd !== undefined && typeof cwd !== 'string')) {
    throw new TypeError('Invalid browse input')
  }
  return cwd === undefined ? { partialPath } : { partialPath, cwd }
}

function decodeCreateNewProjectInput(value: unknown): CreateNewProjectInput {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Invalid new project input')
  }
  const { name, parentPath } = value as Record<string, unknown>
  if (typeof name !== 'string' || typeof parentPath !== 'string') {
    throw new TypeError('Invalid new project input')
  }
  return { name, parentPath }
}

/** Long enough for any GitHub token kind; the auth service checks the shape. */
const MAX_TOKEN_INPUT_LENGTH = 1024

function requireToken(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_TOKEN_INPUT_LENGTH) {
    throw new TypeError('Invalid token')
  }
  return value
}

function decodePickFolderOptions(value: unknown): PickFolderOptions | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { initialPath } = value as Record<string, unknown>
  return typeof initialPath === 'string' ? { initialPath } : undefined
}

export function registerIpcHandlers(deps: IpcHandlerDependencies): void {
  const ipc = deps.ipc
  const now = deps.now ?? (() => new Date())

  ipc.handle(IPC_CHANNELS.getAppInfo, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    electronVersion: process.versions.electron
  }))

  ipc.handle(IPC_CHANNELS.setThemeSource, async (_event, source: unknown): Promise<void> => {
    if (!isThemeSource(source)) {
      throw new TypeError('Invalid theme source')
    }
    nativeTheme.themeSource = source
    // Persisted so the next launch applies it before the window paints. The
    // renderer re-sends its mode on every launch; skip the write when unchanged.
    if (deps.settingsStore.get().appearanceMode === source) return
    try {
      await deps.settingsStore.update({ appearanceMode: source })
    } catch (cause) {
      console.error('Failed to persist the appearance mode.', cause)
    }
  })

  // Synchronous so the renderer can read the initial layout before first paint.
  ipc.onSync(
    IPC_CHANNELS.getWindowFullscreenState,
    (event) => {
      event.returnValue = BrowserWindow.fromWebContents(event.sender)?.isFullScreen() === true
    },
    false
  )

  ipc.handle(IPC_CHANNELS.getClientSettings, (): Promise<ClientSettings> =>
    deps.settingsStore.load()
  )

  ipc.handle(
    IPC_CHANNELS.setOnboardingCompleted,
    (_event, completed: unknown): Promise<ClientSettings> => {
      if (typeof completed !== 'boolean') {
        throw new TypeError('Invalid onboarding state')
      }
      return deps.settingsStore.update({
        onboardingCompletedAt: completed ? now().toISOString() : null
      })
    }
  )

  ipc.handle(IPC_CHANNELS.getProviders, (): Promise<ServerProvider[]> =>
    deps.providerRegistry.getProviders()
  )

  ipc.handle(IPC_CHANNELS.refreshProviders, (): Promise<ServerProvider[]> =>
    deps.providerRegistry.refreshProviders()
  )

  ipc.handle(IPC_CHANNELS.refreshProvider, (_event, input: unknown): Promise<ServerProvider> =>
    deps.providerRegistry.refreshProvider(
      requireInput(input, decodeProviderRefreshInput, 'provider refresh input').provider
    )
  )

  ipc.handle(IPC_CHANNELS.listProjects, (): Promise<Project[]> => deps.projectService.list())

  ipc.handle(IPC_CHANNELS.addProject, (_event, path: unknown): Promise<AddProjectResult> => {
    if (typeof path !== 'string') {
      throw new TypeError('Invalid project path')
    }
    return deps.projectService.addProject(path)
  })

  ipc.handle(
    IPC_CHANNELS.createNewProject,
    (_event, input: unknown): Promise<CreateNewProjectResult> =>
      deps.projectService.createNewProject(decodeCreateNewProjectInput(input))
  )

  // Removing the active workspace switches to none first, so its work stops
  // before the project's removal cleanup runs.
  ipc.handle(IPC_CHANNELS.removeProject, (_event, projectId: unknown): Promise<boolean> =>
    deps.workspace.removeWorkspace(requireProjectId(projectId))
  )

  ipc.handle(IPC_CHANNELS.openProject, (_event, projectId: unknown): Promise<Project | null> =>
    deps.projectService.openProject(requireProjectId(projectId))
  )

  // Takes a project id rather than a path so the renderer cannot open arbitrary paths.
  ipc.handle(IPC_CHANNELS.revealProject, async (_event, projectId: unknown): Promise<void> => {
    const project = await deps.projectService.getProject(requireProjectId(projectId))
    if (!project) {
      throw new Error('Project not found')
    }
    const error = await deps.openPath(project.workspaceRoot)
    if (error) {
      throw new Error(error)
    }
  })

  // Every window gets the new list, including changes made from the main
  // process (a finished clone), so renderers never poll.
  deps.projectService.subscribe((projects) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed()) continue
      window.webContents.send(IPC_CHANNELS.projectsChanged, projects)
    }
  })

  // The active workspace: the renderer asks main to switch, main stops the
  // previous workspace and pushes the result to every window.
  ipc.handle(IPC_CHANNELS.activeWorkspaceGet, async (): Promise<ActiveWorkspaceSnapshot> => ({
    activeProjectId: await deps.workspace.get()
  }))

  ipc.handle(IPC_CHANNELS.activeWorkspaceBusy, (): Promise<ActiveWorkspaceBusyReading> =>
    deps.workspace.busy()
  )

  ipc.handle(
    IPC_CHANNELS.activeWorkspacePreview,
    (_event, input: unknown): Promise<WorkspaceSwitchPreview> =>
      deps.workspace.preview(
        requireInput(input, decodeWorkspaceTargetInput, 'workspace target').projectId
      )
  )

  ipc.handle(
    IPC_CHANNELS.activeWorkspaceSwitch,
    (_event, input: unknown): Promise<WorkspaceSwitchResult> =>
      deps.workspace.switchTo(
        requireInput(input, decodeWorkspaceTargetInput, 'workspace target').projectId
      )
  )

  deps.workspace.subscribe((activeProjectId) => {
    const snapshot: ActiveWorkspaceSnapshot = { activeProjectId }
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed()) continue
      window.webContents.send(IPC_CHANNELS.activeWorkspaceChanged, snapshot)
    }
  })

  // Each window reports the review it holds unsent; a window that reloads,
  // crashes or closes holds none. A closed review goes to every window.
  const reportingReviewWindows = new Set<number>()
  ipc.on(IPC_CHANNELS.activeWorkspaceReviewReport, (event, input: unknown) => {
    const report = decodeWorkspaceReviewReport(input)
    if (!report) return
    const sender = event.sender
    const id = sender.id
    if (!reportingReviewWindows.has(id)) {
      reportingReviewWindows.add(id)
      sender.once('destroyed', () => {
        reportingReviewWindows.delete(id)
        deps.workspaceReviews.forget(id)
      })
      sender.on('render-process-gone', () => deps.workspaceReviews.forget(id))
      sender.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) deps.workspaceReviews.forget(id)
      })
    }
    deps.workspaceReviews.report(id, report.projectId)
  })

  deps.workspaceReviews.subscribe((projectId) => {
    const closed: WorkspaceReviewClosed = { projectId }
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed()) continue
      window.webContents.send(IPC_CHANNELS.activeWorkspaceReviewClosed, closed)
    }
  })

  ipc.handle(
    IPC_CHANNELS.startProjectClone,
    (_event, input: unknown): Promise<ProjectCloneSnapshot> =>
      deps.projectCloneTracker.start(decodeCloneStartInput(input))
  )

  ipc.handle(IPC_CHANNELS.cancelProjectClone, (_event, cloneId: unknown): Promise<boolean> =>
    deps.projectCloneTracker.cancel(requireCloneId(cloneId))
  )

  ipc.handle(IPC_CHANNELS.retryProjectClone, (_event, cloneId: unknown): Promise<boolean> =>
    deps.projectCloneTracker.retry(requireCloneId(cloneId))
  )

  ipc.handle(IPC_CHANNELS.dismissProjectClone, (_event, cloneId: unknown): boolean =>
    deps.projectCloneTracker.dismiss(requireCloneId(cloneId))
  )

  ipc.handle(IPC_CHANNELS.listProjectClones, (): ProjectCloneSnapshot[] =>
    deps.projectCloneTracker.list()
  )

  // Clones run detached from the window that started them; every window
  // follows them (the tracker throttles progress).
  deps.projectCloneTracker.subscribe((clones) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed()) continue
      window.webContents.send(IPC_CHANNELS.projectClonesChanged, clones)
    }
  })

  ipc.handle(
    IPC_CHANNELS.browseFilesystem,
    (_event, input: unknown): Promise<FilesystemBrowseResult> =>
      deps.browseFilesystem(decodeBrowseInput(input))
  )

  ipc.handle(IPC_CHANNELS.pickFolder, (event, options: unknown): Promise<string | null> =>
    deps.pickFolder(
      decodePickFolderOptions(options),
      BrowserWindow.fromWebContents(event.sender) ?? null
    )
  )

  // The token goes in and never comes back: every answer is a GitHubAuthStatus.
  ipc.handle(IPC_CHANNELS.getGitHubAuthStatus, (): Promise<GitHubAuthStatus> =>
    deps.gitHubAuth.status()
  )

  ipc.handle(IPC_CHANNELS.setGitHubToken, (_event, token: unknown): Promise<GitHubAuthStatus> =>
    deps.gitHubAuth.setToken(requireToken(token))
  )

  ipc.handle(IPC_CHANNELS.clearGitHubToken, (): Promise<GitHubAuthStatus> =>
    deps.gitHubAuth.clearToken()
  )

  ipc.handle(
    IPC_CHANNELS.listPullRequests,
    (_event, input: unknown): Promise<PullRequestListResponse> =>
      deps.pullRequests.list(decodePullRequestListInput(input))
  )

  // A refresh is the reader asking, so it is never a background read.
  ipc.handle(
    IPC_CHANNELS.refreshPullRequests,
    (_event, input: unknown): Promise<PullRequestListResponse> =>
      deps.pullRequests.list(
        { ...decodePullRequestListInput(input), background: false },
        { refresh: true }
      )
  )

  ipc.handle(
    IPC_CHANNELS.getPullRequestDetail,
    (_event, input: unknown): Promise<PullRequestDetailResponse> =>
      deps.pullRequests.detail(decodePullRequestDetailInput(input))
  )

  // The diff asks the same question as the detail, so it is checked the same way.
  ipc.handle(
    IPC_CHANNELS.getPullRequestDiff,
    (_event, input: unknown): Promise<PullRequestDiffResponse> =>
      deps.pullRequests.diff(decodePullRequestDetailInput(input))
  )

  ipc.handle(
    IPC_CHANNELS.getPullRequestViewedFiles,
    (_event, input: unknown): Promise<PullRequestViewedFilesResponse> =>
      deps.pullRequests.viewedFiles(decodePullRequestDetailInput(input))
  )

  // A write: only the decoded fields reach main's GitHub call, which adds the token itself.
  ipc.handle(
    IPC_CHANNELS.setPullRequestFilesViewed,
    (_event, input: unknown): Promise<PullRequestSetFilesViewedResponse> =>
      deps.pullRequests.setFilesViewed(decodePullRequestSetFilesViewedInput(input))
  )

  ipc.handle(
    IPC_CHANNELS.getPullRequestReviewThreads,
    (_event, input: unknown): Promise<PullRequestReviewThreadsResponse> =>
      deps.pullRequests.reviewThreads(decodePullRequestDetailInput(input))
  )

  // Writes: only the decoded fields reach main's GitHub call, which adds the token itself.
  ipc.handle(
    IPC_CHANNELS.replyToPullRequestReviewThread,
    (_event, input: unknown): Promise<PullRequestReviewThreadWriteResponse> =>
      deps.pullRequests.replyToReviewThread(decodePullRequestReplyToReviewThreadInput(input))
  )

  ipc.handle(
    IPC_CHANNELS.setPullRequestReviewThreadResolved,
    (_event, input: unknown): Promise<PullRequestReviewThreadWriteResponse> =>
      deps.pullRequests.setReviewThreadResolved(
        decodePullRequestSetReviewThreadResolvedInput(input)
      )
  )

  ipc.handle(
    IPC_CHANNELS.submitPullRequestReview,
    (_event, input: unknown): Promise<PullRequestSubmitReviewResponse> =>
      deps.pullRequests.submitReview(decodePullRequestSubmitReviewInput(input))
  )

  ipc.handle(
    IPC_CHANNELS.mergePullRequest,
    (_event, input: unknown): Promise<PullRequestMergeResponse> =>
      deps.pullRequests.merge(decodePullRequestMergeInput(input))
  )

  // The renderer names a project; main reads its branch with git and asks GitHub.
  ipc.handle(
    IPC_CHANNELS.getCurrentPullRequest,
    (_event, input: unknown): Promise<CurrentPullRequestResponse> =>
      deps.currentPullRequest.current(
        requireInput(input, decodeCurrentPullRequestInput, 'current pull request input')
      )
  )

  ipc.handle(IPC_CHANNELS.openPullRequestUrl, async (_event, url: unknown): Promise<void> => {
    const allowed = toAllowedGitHubUrl(url)
    if (allowed === null) {
      throw new TypeError('Only https://github.com/ pages can be opened.')
    }
    await deps.openExternal(allowed)
  })

  // Terminals: the renderer names a project; main picks the folder, shell and env. A shell
  // opens in the active workspace only, held against a switch whose teardown would miss it.
  ipc.handle(
    IPC_CHANNELS.terminalOpen,
    async (_event, input: unknown): Promise<TerminalSnapshot> => {
      const open = requireInput(input, decodeTerminalOpenInput, 'terminal open input')
      const snapshot = await deps.workspace.whileActive(open.projectId, () =>
        deps.terminals.open(open)
      )
      if (snapshot === null) throw new Error('Terminals run in the active workspace only.')
      return snapshot
    }
  )

  // Setup shells: the renderer names a provider and an action, never a command.
  ipc.handle(IPC_CHANNELS.terminalOpenSetup, (_event, input: unknown): Promise<TerminalSnapshot> =>
    deps.openSetupTerminal(
      requireInput(input, decodeSetupTerminalOpenInput, 'setup terminal input')
    )
  )

  // The agent shell: the renderer names a workspace and a size, never a command.
  ipc.handle(IPC_CHANNELS.terminalOpenAgent, (_event, input: unknown): Promise<TerminalSnapshot> =>
    deps.openAgentTerminal(
      requireInput(input, decodeAgentTerminalOpenInput, 'agent terminal input')
    )
  )

  ipc.handle(IPC_CHANNELS.terminalClose, (_event, input: unknown): Promise<boolean> =>
    deps.terminals.close(requireInput(input, decodeTerminalCloseInput, 'terminal close input'))
  )

  ipc.handle(IPC_CHANNELS.terminalList, (_event, input: unknown): TerminalSummary[] =>
    deps.terminals.list(requireInput(input, decodeTerminalListInput, 'terminal list input'))
  )

  // Keystrokes and resizes are fire-and-forget `send`s: no promise or reply
  // per key, and they reach main in the order they were sent. Nothing can be
  // answered, so malformed input is logged and dropped.
  ipc.on(IPC_CHANNELS.terminalWrite, (_event, input: unknown) => {
    const write = decodeTerminalWriteInput(input)
    if (write === null) {
      console.warn('Ignored a malformed terminal write.')
      return
    }
    deps.terminals.write(write)
  })

  ipc.on(IPC_CHANNELS.terminalResize, (_event, input: unknown) => {
    const resize = decodeTerminalResizeInput(input)
    if (resize === null) {
      console.warn('Ignored a malformed terminal resize.')
      return
    }
    deps.terminals.resize(resize)
  })

  // Dev servers: the renderer names a project; main picks the folder, commands and env. A dev
  // server starts in the active workspace only, held against a switch whose teardown would
  // miss it. Reading, trusting and stopping work for any project.
  const startDevServer = async (input: DevServerProjectInput): Promise<DevServerSnapshot> => {
    const snapshot = await deps.workspace.whileActive(input.projectId, () =>
      deps.devServers.start(input)
    )
    if (snapshot === null) throw new Error('Dev servers run in the active workspace only.')
    return snapshot
  }
  const devServerActions = [
    [IPC_CHANNELS.devServerGet, deps.devServers.get],
    [IPC_CHANNELS.devServerTrust, deps.devServers.trust],
    [IPC_CHANNELS.devServerStart, startDevServer],
    [IPC_CHANNELS.devServerStop, deps.devServers.stop]
  ] as const
  for (const [channel, action] of devServerActions) {
    ipc.handle(channel, (_event, input: unknown): Promise<DevServerSnapshot> =>
      action(requireInput(input, decodeDevServerProjectInput, 'dev server input'))
    )
  }

  // Local changes: the renderer names a project; main resolves its folder and runs git there.
  ipc.handle(
    IPC_CHANNELS.getLocalChanges,
    (_event, input: unknown): Promise<LocalChangesResponse> =>
      deps.localChanges.changes(requireInput(input, decodeLocalChangesInput, 'local changes input'))
  )
  ipc.handle(
    IPC_CHANNELS.getLocalGitStatus,
    (_event, input: unknown): Promise<LocalGitStatusResponse> =>
      deps.localChanges.status(
        requireInput(input, decodeLocalChangesInput, 'local git status input')
      )
  )
  ipc.handle(
    IPC_CHANNELS.getLocalFilePatch,
    (_event, input: unknown): Promise<LocalFilePatchResponse> =>
      deps.localChanges.filePatch(
        requireInput(input, decodeLocalFilePatchInput, 'local file patch input')
      )
  )
  ipc.handle(
    IPC_CHANNELS.listProjectFiles,
    (_event, input: unknown): Promise<ProjectFilesResponse> =>
      deps.projectFiles.files(requireInput(input, decodeProjectFilesInput, 'project files input'))
  )
  // The path is the renderer's; the service refuses one that leads outside the project's folder.
  ipc.handle(IPC_CHANNELS.readProjectFile, (_event, input: unknown): Promise<ProjectFileResponse> =>
    deps.projectFiles.readFile(requireInput(input, decodeProjectFileInput, 'project file input'))
  )

  // The embedded browser: the renderer names a project, its guest's
  // webContents id and URLs. Main checks that the guest belongs to the
  // asking window and the project's partition, and loads http(s) URLs only.
  ipc.handle(IPC_CHANNELS.previewRegisterWebview, (event, input: unknown): Promise<PreviewState> =>
    deps.preview.register(
      requireInput(input, decodePreviewRegisterInput, 'preview register input'),
      event.sender
    )
  )

  ipc.handle(IPC_CHANNELS.previewNavigate, (_event, input: unknown): Promise<PreviewState> =>
    deps.preview.navigate(requireInput(input, decodePreviewNavigateInput, 'preview navigate input'))
  )

  ipc.handle(IPC_CHANNELS.previewGetState, (_event, input: unknown): PreviewState =>
    deps.preview.getState(requireInput(input, decodePreviewProjectInput, 'preview input'))
  )

  ipc.handle(IPC_CHANNELS.previewPartition, (_event, input: unknown): string =>
    deps.preview.partition(requireInput(input, decodePreviewProjectInput, 'preview input'))
  )

  const previewActions = [
    [IPC_CHANNELS.previewGoBack, deps.preview.goBack],
    [IPC_CHANNELS.previewGoForward, deps.preview.goForward],
    [IPC_CHANNELS.previewRefresh, deps.preview.reload],
    [IPC_CHANNELS.previewHardReload, deps.preview.hardReload],
    [IPC_CHANNELS.previewZoomIn, deps.preview.zoomIn],
    [IPC_CHANNELS.previewZoomOut, deps.preview.zoomOut],
    [IPC_CHANNELS.previewResetZoom, deps.preview.resetZoom],
    [IPC_CHANNELS.previewOpenDevTools, deps.preview.openDevTools]
  ] as const
  ipc.handle(
    IPC_CHANNELS.previewCopyScreenshot,
    (_event, input: unknown): Promise<PreviewScreenshotCopyResult> =>
      deps.copyPreviewScreenshot(
        requireInput(input, decodePreviewProjectInput, 'preview input').projectId
      )
  )

  // Element pick: the renderer names a project; main talks to its guest.
  ipc.handle(IPC_CHANNELS.previewPickStart, (_event, input: unknown): Promise<void> =>
    deps.previewPick.start(
      requireInput(input, decodePreviewProjectInput, 'preview input').projectId
    )
  )

  ipc.handle(IPC_CHANNELS.previewPickCancel, (_event, input: unknown): boolean =>
    deps.previewPick.cancel(
      requireInput(input, decodePreviewProjectInput, 'preview input').projectId
    )
  )

  // The Console tab: warnings and errors from the log `preview_console`
  // reads, after the renderer's cursor, and how many of those (not debug or
  // info) were dropped. Reading never changes the log.
  ipc.handle(IPC_CHANNELS.previewConsoleRead, (_event, input: unknown): PreviewConsoleRead => {
    const { projectId, since } = requireInput(
      input,
      decodePreviewConsoleReadInput,
      'preview console input'
    )
    const { entries, cursor, dropped } = deps.previewConsole.read(projectId, {
      since,
      level: 'warning',
      droppedAtLevel: true
    })
    return { projectId, entries, cursor, dropped }
  })

  for (const [channel, action] of previewActions) {
    ipc.handle(channel, (_event, input: unknown): Promise<PreviewState> =>
      action(requireInput(input, decodePreviewProjectInput, 'preview input'))
    )
  }

  // The network log: the renderer names a project and a cursor; new and
  // updated entries are pushed on `previewNetworkEntries` from main's wiring.
  ipc.handle(IPC_CHANNELS.previewNetworkRead, (_event, input: unknown): PreviewNetworkRead => {
    const { projectId, since } = requireInput(
      input,
      decodePreviewNetworkReadInput,
      'preview network input'
    )
    return { projectId, ...deps.previewNetwork.read(projectId, { since }) }
  })

  // Local servers: a window retains discovery while it offers them. Retains
  // are counted per window (no input is read) and forgotten when the window
  // reloads, crashes or closes, so a renderer that never released them does
  // not keep main scanning. The list goes to the retaining windows only.
  const watchedLocalServerWindows = new Set<number>()
  ipc.handle(IPC_CHANNELS.localServersRetain, (event): void => {
    const sender = event.sender
    const id = sender.id
    if (!watchedLocalServerWindows.has(id)) {
      watchedLocalServerWindows.add(id)
      sender.once('destroyed', () => {
        watchedLocalServerWindows.delete(id)
        deps.localServers.drop(id)
      })
      sender.on('render-process-gone', () => deps.localServers.drop(id))
      sender.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) deps.localServers.drop(id)
      })
    }
    deps.localServers.retain(id, (snapshot) => {
      if (!sender.isDestroyed()) sender.send(IPC_CHANNELS.localServersChanged, snapshot)
    })
  })

  ipc.handle(IPC_CHANNELS.localServersRelease, (event): void => {
    deps.localServers.release(event.sender.id)
  })

  // The MCP server: the renderer reads its status (never the token), asks
  // for a new token, and reports the project on screen. Reports are
  // fire-and-forget, so malformed ones are logged and dropped.
  ipc.handle(IPC_CHANNELS.mcpGetStatus, (): McpServerStatus => deps.mcp.status())

  ipc.handle(IPC_CHANNELS.mcpRegenerateToken, (): Promise<McpServerStatus> =>
    deps.mcp.regenerateToken()
  )

  // Agent registration: the renderer names an agent and an action, main
  // runs the CLI with the token it keeps; only statuses come back.
  ipc.handle(IPC_CHANNELS.mcpAgentStatus, (): Promise<McpAgentRegistration[]> =>
    deps.mcp.agents.status()
  )

  ipc.handle(IPC_CHANNELS.mcpAgentAction, (_event, input: unknown): Promise<McpAgentActionResult> =>
    deps.mcp.agents.apply(requireInput(input, decodeMcpAgentActionInput, 'agent action'))
  )

  // Env vars: the renderer names a project and a bare `.env*` file name;
  // main resolves every path. Secret values arrive only to be stored and
  // leave only through the explicit reveal; errors never quote them.
  ipc.handle(IPC_CHANNELS.projectEnvGet, (_event, input: unknown): Promise<ProjectEnvSnapshot> =>
    deps.projectEnv.get(requireInput(input, decodeProjectEnvProjectInput, 'env input'))
  )

  ipc.handle(
    IPC_CHANNELS.projectEnvSetFileValue,
    (_event, input: unknown): Promise<ProjectEnvSnapshot> =>
      deps.projectEnv.setFileValue(
        requireInput(input, decodeSetProjectEnvFileValueInput, 'env file input')
      )
  )

  ipc.handle(
    IPC_CHANNELS.projectEnvSetOverrides,
    (_event, input: unknown): Promise<ProjectEnvSnapshot> =>
      deps.projectEnv.setOverrides(
        requireInput(input, decodeSetProjectEnvOverridesInput, 'env overrides input')
      )
  )

  ipc.handle(
    IPC_CHANNELS.projectEnvSetSecret,
    (_event, input: unknown): Promise<ProjectEnvSnapshot> =>
      deps.projectEnv.setSecret(requireInput(input, decodeSetProjectSecretInput, 'secret input'))
  )

  ipc.handle(
    IPC_CHANNELS.projectEnvDeleteSecret,
    (_event, input: unknown): Promise<ProjectEnvSnapshot> =>
      deps.projectEnv.deleteSecret(requireInput(input, decodeProjectSecretKeyInput, 'secret input'))
  )

  ipc.handle(
    IPC_CHANNELS.projectEnvRevealSecret,
    (_event, input: unknown): Promise<string | null> =>
      deps.projectEnv.revealSecret(requireInput(input, decodeProjectSecretKeyInput, 'secret input'))
  )

  // Global secrets: the same rules without a project; set in Settings.
  ipc.handle(IPC_CHANNELS.globalEnvGet, (): Promise<GlobalEnvSnapshot> =>
    deps.projectEnv.getGlobal()
  )

  ipc.handle(
    IPC_CHANNELS.globalEnvSetSecret,
    (_event, input: unknown): Promise<GlobalEnvSnapshot> =>
      deps.projectEnv.setGlobalSecret(
        requireInput(input, decodeSetGlobalSecretInput, 'secret input')
      )
  )

  ipc.handle(
    IPC_CHANNELS.globalEnvDeleteSecret,
    (_event, input: unknown): Promise<GlobalEnvSnapshot> =>
      deps.projectEnv.deleteGlobalSecret(
        requireInput(input, decodeGlobalSecretKeyInput, 'secret input')
      )
  )

  ipc.handle(IPC_CHANNELS.globalEnvRevealSecret, (_event, input: unknown): Promise<string | null> =>
    deps.projectEnv.revealGlobalSecret(
      requireInput(input, decodeGlobalSecretKeyInput, 'secret input')
    )
  )
}
