import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  IPC_CHANNELS,
  decodeActiveWorkspaceSnapshot,
  decodeWorkspaceReviewClosed,
  decodeMcpDrivingSnapshot,
  decodePreviewConsoleBatch,
  decodePreviewConsoleRead,
  decodePreviewNetworkBatch,
  decodePreviewNetworkRead,
  type DesktopBridge,
  type DevServerEvent,
  type LocalServersSnapshot,
  type McpDrivingSnapshot,
  type PreviewShortcutEvent,
  type PreviewState,
  type Project,
  type ProjectCloneSnapshot,
  type TerminalEvent
} from '@shared/contracts'
import type { PreviewPickEvent } from '@shared/contracts/pick'

// Main pushes the projects an agent drives on every change and once each
// page load finishes. The preload listens before any page script runs and
// keeps the latest snapshot, so a listener added later (React mounts after
// the load) starts from the current state.
let agentDriving: McpDrivingSnapshot = { projectIds: [] }
const agentDrivingListeners = new Set<(snapshot: McpDrivingSnapshot) => void>()
ipcRenderer.on(IPC_CHANNELS.mcpDrivingChanged, (_event: IpcRendererEvent, payload: unknown) => {
  const snapshot = decodeMcpDrivingSnapshot(payload)
  if (!snapshot) return
  agentDriving = snapshot
  for (const listener of agentDrivingListeners) listener(snapshot)
})

const bridge: DesktopBridge = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.getAppInfo),
  setThemeSource: (source) => ipcRenderer.invoke(IPC_CHANNELS.setThemeSource, source),
  getWindowFullscreenState: () =>
    ipcRenderer.sendSync(IPC_CHANNELS.getWindowFullscreenState) === true,
  onWindowFullscreenStateChange: (listener) => {
    const handler = (_event: IpcRendererEvent, fullscreen: unknown): void => {
      listener(fullscreen === true)
    }
    ipcRenderer.on(IPC_CHANNELS.windowFullscreenStateChanged, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.windowFullscreenStateChanged, handler)
    }
  },
  getClientSettings: () => ipcRenderer.invoke(IPC_CHANNELS.getClientSettings),
  setOnboardingCompleted: (completed) =>
    ipcRenderer.invoke(IPC_CHANNELS.setOnboardingCompleted, completed),
  getProviders: () => ipcRenderer.invoke(IPC_CHANNELS.getProviders),
  refreshProviders: () => ipcRenderer.invoke(IPC_CHANNELS.refreshProviders),
  refreshProvider: (input) => ipcRenderer.invoke(IPC_CHANNELS.refreshProvider, input),
  listProjects: () => ipcRenderer.invoke(IPC_CHANNELS.listProjects),
  addProject: (path) => ipcRenderer.invoke(IPC_CHANNELS.addProject, path),
  createNewProject: (input) => ipcRenderer.invoke(IPC_CHANNELS.createNewProject, input),
  removeProject: (projectId) => ipcRenderer.invoke(IPC_CHANNELS.removeProject, projectId),
  openProject: (projectId) => ipcRenderer.invoke(IPC_CHANNELS.openProject, projectId),
  revealProject: (projectId) => ipcRenderer.invoke(IPC_CHANNELS.revealProject, projectId),
  onProjectsChanged: (listener) => {
    const handler = (_event: IpcRendererEvent, projects: Project[]): void => {
      listener(projects)
    }
    ipcRenderer.on(IPC_CHANNELS.projectsChanged, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.projectsChanged, handler)
    }
  },
  getActiveWorkspace: () => ipcRenderer.invoke(IPC_CHANNELS.activeWorkspaceGet),
  getActiveWorkspaceBusy: () => ipcRenderer.invoke(IPC_CHANNELS.activeWorkspaceBusy),
  previewWorkspaceSwitch: (projectId) =>
    ipcRenderer.invoke(IPC_CHANNELS.activeWorkspacePreview, { projectId }),
  switchWorkspace: (projectId) =>
    ipcRenderer.invoke(IPC_CHANNELS.activeWorkspaceSwitch, { projectId }),
  onActiveWorkspaceChange: (listener) => {
    const handler = (_event: IpcRendererEvent, payload: unknown): void => {
      const snapshot = decodeActiveWorkspaceSnapshot(payload)
      if (snapshot) listener(snapshot)
    }
    ipcRenderer.on(IPC_CHANNELS.activeWorkspaceChanged, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.activeWorkspaceChanged, handler)
    }
  },
  reportWorkspaceReview: (projectId) =>
    ipcRenderer.send(IPC_CHANNELS.activeWorkspaceReviewReport, { projectId }),
  onWorkspaceReviewClosed: (listener) => {
    const handler = (_event: IpcRendererEvent, payload: unknown): void => {
      const closed = decodeWorkspaceReviewClosed(payload)
      if (closed) listener(closed.projectId)
    }
    ipcRenderer.on(IPC_CHANNELS.activeWorkspaceReviewClosed, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.activeWorkspaceReviewClosed, handler)
    }
  },
  startProjectClone: (input) => ipcRenderer.invoke(IPC_CHANNELS.startProjectClone, input),
  cancelProjectClone: (cloneId) => ipcRenderer.invoke(IPC_CHANNELS.cancelProjectClone, cloneId),
  retryProjectClone: (cloneId) => ipcRenderer.invoke(IPC_CHANNELS.retryProjectClone, cloneId),
  dismissProjectClone: (cloneId) => ipcRenderer.invoke(IPC_CHANNELS.dismissProjectClone, cloneId),
  listProjectClones: () => ipcRenderer.invoke(IPC_CHANNELS.listProjectClones),
  onProjectClonesChanged: (listener) => {
    const handler = (_event: IpcRendererEvent, clones: ProjectCloneSnapshot[]): void => {
      listener(clones)
    }
    ipcRenderer.on(IPC_CHANNELS.projectClonesChanged, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.projectClonesChanged, handler)
    }
  },
  browseFilesystem: (input) => ipcRenderer.invoke(IPC_CHANNELS.browseFilesystem, input),
  pickFolder: (options) => ipcRenderer.invoke(IPC_CHANNELS.pickFolder, options),
  getGitHubAuthStatus: () => ipcRenderer.invoke(IPC_CHANNELS.getGitHubAuthStatus),
  setGitHubToken: (token) => ipcRenderer.invoke(IPC_CHANNELS.setGitHubToken, token),
  clearGitHubToken: () => ipcRenderer.invoke(IPC_CHANNELS.clearGitHubToken),
  listPullRequests: (input) => ipcRenderer.invoke(IPC_CHANNELS.listPullRequests, input),
  refreshPullRequests: (input) => ipcRenderer.invoke(IPC_CHANNELS.refreshPullRequests, input),
  openPullRequestUrl: (url) => ipcRenderer.invoke(IPC_CHANNELS.openPullRequestUrl, url),
  getPullRequestDetail: (input) => ipcRenderer.invoke(IPC_CHANNELS.getPullRequestDetail, input),
  getPullRequestDiff: (input) => ipcRenderer.invoke(IPC_CHANNELS.getPullRequestDiff, input),
  getPullRequestViewedFiles: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.getPullRequestViewedFiles, input),
  setPullRequestFilesViewed: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.setPullRequestFilesViewed, input),
  getPullRequestReviewThreads: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.getPullRequestReviewThreads, input),
  getCurrentPullRequest: (input) => ipcRenderer.invoke(IPC_CHANNELS.getCurrentPullRequest, input),
  replyToPullRequestReviewThread: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.replyToPullRequestReviewThread, input),
  setPullRequestReviewThreadResolved: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.setPullRequestReviewThreadResolved, input),
  submitPullRequestReview: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.submitPullRequestReview, input),
  mergePullRequest: (input) => ipcRenderer.invoke(IPC_CHANNELS.mergePullRequest, input),
  openTerminal: (input) => ipcRenderer.invoke(IPC_CHANNELS.terminalOpen, input),
  openSetupTerminal: (input) => ipcRenderer.invoke(IPC_CHANNELS.terminalOpenSetup, input),
  openAgentTerminal: (input) => ipcRenderer.invoke(IPC_CHANNELS.terminalOpenAgent, input),
  // Fire-and-forget: keystrokes and resizes need no reply (see registerIpcHandlers).
  writeTerminal: (input) => ipcRenderer.send(IPC_CHANNELS.terminalWrite, input),
  resizeTerminal: (input) => ipcRenderer.send(IPC_CHANNELS.terminalResize, input),
  closeTerminal: (input) => ipcRenderer.invoke(IPC_CHANNELS.terminalClose, input),
  listTerminals: (input) => ipcRenderer.invoke(IPC_CHANNELS.terminalList, input),
  onTerminalEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, terminalEvent: TerminalEvent): void => {
      listener(terminalEvent)
    }
    ipcRenderer.on(IPC_CHANNELS.terminalEvent, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.terminalEvent, handler)
    }
  },
  getDevServer: (input) => ipcRenderer.invoke(IPC_CHANNELS.devServerGet, input),
  trustDevServer: (input) => ipcRenderer.invoke(IPC_CHANNELS.devServerTrust, input),
  startDevServer: (input) => ipcRenderer.invoke(IPC_CHANNELS.devServerStart, input),
  stopDevServer: (input) => ipcRenderer.invoke(IPC_CHANNELS.devServerStop, input),
  onDevServerEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, devServerEvent: DevServerEvent): void => {
      listener(devServerEvent)
    }
    ipcRenderer.on(IPC_CHANNELS.devServerEvent, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.devServerEvent, handler)
    }
  },
  getLocalChanges: (input) => ipcRenderer.invoke(IPC_CHANNELS.getLocalChanges, input),
  getLocalGitStatus: (input) => ipcRenderer.invoke(IPC_CHANNELS.getLocalGitStatus, input),
  getLocalFilePatch: (input) => ipcRenderer.invoke(IPC_CHANNELS.getLocalFilePatch, input),
  listProjectFiles: (input) => ipcRenderer.invoke(IPC_CHANNELS.listProjectFiles, input),
  readProjectFile: (input) => ipcRenderer.invoke(IPC_CHANNELS.readProjectFile, input),
  getProjectEnv: (input) => ipcRenderer.invoke(IPC_CHANNELS.projectEnvGet, input),
  setProjectEnvFileValue: (input) => ipcRenderer.invoke(IPC_CHANNELS.projectEnvSetFileValue, input),
  setProjectEnvOverrides: (input) => ipcRenderer.invoke(IPC_CHANNELS.projectEnvSetOverrides, input),
  setProjectSecret: (input) => ipcRenderer.invoke(IPC_CHANNELS.projectEnvSetSecret, input),
  deleteProjectSecret: (input) => ipcRenderer.invoke(IPC_CHANNELS.projectEnvDeleteSecret, input),
  revealProjectSecret: (input) => ipcRenderer.invoke(IPC_CHANNELS.projectEnvRevealSecret, input),
  getGlobalEnv: () => ipcRenderer.invoke(IPC_CHANNELS.globalEnvGet),
  setGlobalSecret: (input) => ipcRenderer.invoke(IPC_CHANNELS.globalEnvSetSecret, input),
  deleteGlobalSecret: (input) => ipcRenderer.invoke(IPC_CHANNELS.globalEnvDeleteSecret, input),
  revealGlobalSecret: (input) => ipcRenderer.invoke(IPC_CHANNELS.globalEnvRevealSecret, input),
  registerPreview: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewRegisterWebview, input),
  getPreviewState: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewGetState, input),
  getPreviewPartition: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewPartition, input),
  navigatePreview: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewNavigate, input),
  goBackPreview: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewGoBack, input),
  goForwardPreview: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewGoForward, input),
  reloadPreview: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewRefresh, input),
  hardReloadPreview: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewHardReload, input),
  zoomInPreview: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewZoomIn, input),
  zoomOutPreview: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewZoomOut, input),
  resetPreviewZoom: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewResetZoom, input),
  openPreviewDevTools: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewOpenDevTools, input),
  copyPreviewScreenshot: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewCopyScreenshot, input),
  startPreviewPick: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewPickStart, input),
  cancelPreviewPick: (input) => ipcRenderer.invoke(IPC_CHANNELS.previewPickCancel, input),
  // Passed on as received: the renderer decodes it (this preload must not
  // import the pick contract, which the guest preload bundles).
  onPreviewPick: (listener) => {
    const handler = (_event: IpcRendererEvent, pickEvent: PreviewPickEvent): void => {
      listener(pickEvent)
    }
    ipcRenderer.on(IPC_CHANNELS.previewPickEvent, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.previewPickEvent, handler)
    }
  },
  onPreviewState: (listener) => {
    const handler = (_event: IpcRendererEvent, state: PreviewState): void => {
      listener(state)
    }
    ipcRenderer.on(IPC_CHANNELS.previewStateChange, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.previewStateChange, handler)
    }
  },
  onPreviewShortcut: (listener) => {
    const handler = (_event: IpcRendererEvent, shortcut: PreviewShortcutEvent): void => {
      listener(shortcut)
    }
    ipcRenderer.on(IPC_CHANNELS.previewShortcut, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.previewShortcut, handler)
    }
  },
  // The Console tab: both directions decoded here, malformed payloads dropped.
  readPreviewConsole: async (input) => {
    const read = decodePreviewConsoleRead(
      await ipcRenderer.invoke(IPC_CHANNELS.previewConsoleRead, input)
    )
    if (!read) throw new Error('The console log answered a malformed read.')
    return read
  },
  onPreviewConsole: (listener) => {
    const handler = (_event: IpcRendererEvent, payload: unknown): void => {
      const batch = decodePreviewConsoleBatch(payload)
      if (batch) listener(batch)
    }
    ipcRenderer.on(IPC_CHANNELS.previewConsoleEntries, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.previewConsoleEntries, handler)
    }
  },
  // The network log: the read and every pushed batch are decoded here, so
  // the renderer only ever sees well-formed, bounded entries.
  readPreviewNetwork: async (input) => {
    const read = decodePreviewNetworkRead(
      await ipcRenderer.invoke(IPC_CHANNELS.previewNetworkRead, input)
    )
    if (!read) throw new TypeError('Invalid preview network read')
    return read
  },
  onPreviewNetwork: (listener) => {
    const handler = (_event: IpcRendererEvent, payload: unknown): void => {
      const batch = decodePreviewNetworkBatch(payload)
      if (batch) listener(batch)
    }
    ipcRenderer.on(IPC_CHANNELS.previewNetworkEntries, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.previewNetworkEntries, handler)
    }
  },
  retainLocalServers: () => ipcRenderer.invoke(IPC_CHANNELS.localServersRetain),
  releaseLocalServers: () => ipcRenderer.invoke(IPC_CHANNELS.localServersRelease),
  onLocalServers: (listener) => {
    const handler = (_event: IpcRendererEvent, snapshot: LocalServersSnapshot): void => {
      listener(snapshot)
    }
    ipcRenderer.on(IPC_CHANNELS.localServersChanged, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.localServersChanged, handler)
    }
  },
  getMcpServerStatus: () => ipcRenderer.invoke(IPC_CHANNELS.mcpGetStatus),
  regenerateMcpToken: () => ipcRenderer.invoke(IPC_CHANNELS.mcpRegenerateToken),
  onAgentDriving: (listener) => {
    agentDrivingListeners.add(listener)
    listener(agentDriving)
    return () => {
      agentDrivingListeners.delete(listener)
    }
  },
  getMcpAgentRegistrations: () => ipcRenderer.invoke(IPC_CHANNELS.mcpAgentStatus),
  applyMcpAgentAction: (input) => ipcRenderer.invoke(IPC_CHANNELS.mcpAgentAction, input)
}

// Use `contextBridge` APIs to expose the bridge to the renderer only if context
// isolation is enabled; otherwise attach it to the global object directly.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('desktopBridge', bridge)
  } catch (error) {
    console.error('Failed to expose the desktop bridge.', error)
  }
} else {
  // The preload build has no DOM types; `window` is the global object here.
  ;(globalThis as typeof globalThis & { desktopBridge: DesktopBridge }).desktopBridge = bridge
}
