import {
  app,
  dialog,
  safeStorage,
  session,
  shell,
  webContents,
  BrowserWindow,
  ClipboardItem,
  clipboard,
  ipcMain,
  nativeTheme
} from 'electron'
import { randomBytes } from 'crypto'
import { existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { electronApp, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { IPC_CHANNELS, type McpActiveWorkspace } from '@shared/contracts'
import { DEFAULT_RESOLVED_KEYBINDINGS } from '@shared/keybindings'
import { createAutomationSessions } from './automation/automationSessions'
import { createCdpEndpoint } from './automation/cdpEndpoint'
import { createDebuggerLeases } from './automation/debuggerLease'
import { createPlaywrightConnector } from './automation/playwrightConnection'
import { createDevServerService } from './devServer/devServerService'
import { httpProbe } from './devServer/probe'
import { inspectProject } from './devServer/project'
import { createTrustStore, nodeTrustFs, TRUST_FILE_NAME } from './devServer/trustStore'
import { pickFolder, resolvePickFolderDefaultPath } from './electron/pickFolder'
import { registerIpcHandlers } from './ipc/registerIpcHandlers'
import { createAppSenders, createTrustedIpc } from './ipc/trustedIpc'
import { MCP_CONFIG_FILE_NAME, createMcpConfigStore } from './mcp/mcpConfigStore'
import { DEFAULT_ACTION_TIMEOUT_MS } from './mcp/automationToolInputs'
import { registerAutomationTools } from './mcp/automationTools'
import { registerCaptureTools } from './mcp/captureTools'
import { registerPickTools } from './mcp/pickTools'
import { createAgentRegistrations } from './mcp/agentRegistration'
import { createMcpHttpServer } from './mcp/mcpHttpServer'
import { registerPreviewTools } from './mcp/previewTools'
import { createProjectCloneTracker } from './projects/clone/projectCloneTracker'
import { createProjectService } from './projects/projectService'
import { createProjectStore } from './projects/projectStore'
import { createProjectEnvService } from './projectEnv/projectEnvService'
import { createGlobalSecretsStore, createProjectEnvStore } from './projectEnv/projectEnvStore'
import { createElementPicks } from './preview/elementPick'
import { CONSOLE_PUSH_INTERVAL_MS, createGuestConsoles } from './preview/guestConsoles'
import { createGuestNetwork } from './preview/guestNetwork'
import { createScreenshotCopier } from './preview/guestScreenshot'
import { watchHostWindowShortcuts } from './preview/hostWindowShortcuts'
import { resolveGuestPreload } from './preview/guestPreload'
import { createLocalServerDiscovery } from './preview/localServerDiscovery'
import {
  createPortScanner,
  execFileText,
  nodeProcFileSystem,
  portOfUrl
} from './preview/portScanner'
import { createPreviewService } from './preview/previewService'
import { syncPreviewPartitions } from './preview/syncPreviewPartitions'
import {
  createPreviewPartitions,
  createWebviewSecurity,
  previewPartitionFor
} from './preview/webviewSecurity'
import { checkClaudeProviderStatus } from './providers/claudeProvider'
import { checkCodexProviderStatus } from './providers/codexProvider'
import { createProviderRegistry } from './providers/providerRegistry'
import { openAgentTerminal } from './providers/agentTerminal'
import { openProviderSetupTerminal } from './providers/providerSetupTerminal'
import { runCommand } from './providers/runCommand'
import { createLocalChangesService } from './localChanges/localChangesService'
import { createProjectFilesService } from './localChanges/projectFilesService'
import { createPtyHostClient } from './pty/ptyHostClient'
import { forkPtyHost } from './pty/ptyHostProcess'
import { createSettingsStore } from './settings/settingsStore'
import { createActiveWorkspaceService } from './workspace/activeWorkspaceService'
import { createWorkspaceReviews } from './workspace/workspaceReviews'
import { installShellEnvironment } from './shell/shellEnvironment'
import { createGitHubAuth, createGitHubViewerCache } from './sourceControl/github/gitHubAuth'
import { createGitHubCredentials } from './sourceControl/github/gitHubCredentials'
import { createGitHubGraphQlClient } from './sourceControl/github/gitHubGraphQlClient'
import { createGitHubRateLimit } from './sourceControl/github/gitHubRateLimit'
import { createGitHubRepositoryResolver } from './sourceControl/github/gitHubRepositoryResolver'
import { createGitHubRestClient } from './sourceControl/github/gitHubRestClient'
import { createGitHubTokenStore } from './sourceControl/github/gitHubTokenStore'
import { createCurrentPullRequestService } from './sourceControl/currentPullRequestService'
import { createGitBranchReader } from './sourceControl/gitBranchReader'
import { createPullRequestService } from './sourceControl/pullRequestService'
import { createQuitGuard } from './terminal/quitGuard'
import { dbrowserAgentEnv } from './terminal/terminalEnv'
import { createTerminalService } from './terminal/terminalService'
import { getMainWindowChromeOptions, getWindowAppearance } from './window/windowChrome'
import { browseWorkspaceEntries } from './workspace/workspaceEntries'

// Repair PATH from the login shell before the first provider probe. It runs in
// the background: window creation never waits for it, only the probes do.
const shellEnvironmentReady = installShellEnvironment({
  env: process.env,
  platform: process.platform
}).catch((cause: unknown) => {
  console.warn('Could not read the login shell environment.', cause)
})

const settingsStore = createSettingsStore({ directory: app.getPath('userData') })

const projectService = createProjectService({
  store: createProjectStore({ directory: app.getPath('userData') }),
  // New projects run `git`; wait for the login-shell PATH so it is found.
  gitReady: shellEnvironmentReady,
  // A removed project's dev server and terminals stop, its overrides and
  // secrets are deleted, its browser is forgotten and its browser storage is
  // cleared; the services are created below and only called after a removal.
  onRemoved: async (projectId) => {
    await devServerService.removeProject(projectId)
    await terminalService.closeProject(projectId)
    await projectEnvService.removeProject(projectId)
    previewService.removeProject(projectId)
    elementPicks.removeProject(projectId)
    await webviewSecurity.clearProject(projectId)
  }
})

// IPC: every handler runs only for dbrowser's own windows (their main frame,
// on the app's renderer); each window registers here when it is created.
const appSenders = createAppSenders()
const trustedIpc = createTrustedIpc({
  ipcMain,
  isTrusted: (event) => appSenders.isTrusted(event)
})

// The embedded browser: only the current projects' preview partitions may
// attach a `<webview>` to the window. The gate is synchronous, so the known
// partitions follow the project list.
const previewPartitions = createPreviewPartitions()
syncPreviewPartitions({
  list: () => projectService.list(),
  subscribe: (listener) => projectService.subscribe(listener),
  partitions: previewPartitions
})
// Every guest gets main's own sandboxed preload (element pick), whatever
// the renderer asked for.
const guestPreload = resolveGuestPreload(__dirname, existsSync)
const webviewSecurity = createWebviewSecurity({
  isKnownPartition: (partition) => previewPartitions.has(partition),
  guestPreload,
  openExternal: (url) => shell.openExternal(url),
  sessionFor: (partition) => session.fromPartition(partition)
})

/** Sends a push to every app window still open, like every other push from main. */
function sendToEveryWindow(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    window.webContents.send(channel, payload)
  }
}

// The browsers' guests, registered by the renderer and driven from main. The
// state goes to every window like the other pushes; a shortcut pressed in a
// guest goes to the window hosting it.
const previewService = createPreviewService({
  fromId: (id) => webContents.fromId(id) ?? null,
  sessionFor: (partition) => session.fromPartition(partition),
  isKnownProject: (projectId) => previewPartitions.has(previewPartitionFor(projectId)),
  emit: (state) => {
    sendToEveryWindow(IPC_CHANNELS.previewStateChange, state)
  },
  emitShortcut: (event, host) => {
    if (!host.isDestroyed()) host.send(IPC_CHANNELS.previewShortcut, event)
  },
  platform: process.platform,
  keybindings: DEFAULT_RESOLVED_KEYBINDINGS
})

// Agent automation: a project's guest is driven over CDP through a loopback
// WebSocket (`cdpEndpoint.url(projectId)`, main only). The debugger attaches
// for the first CDP client and detaches after the last; a replaced, closed
// or removed guest ends its lease.
const cdpEndpoint = createCdpEndpoint({
  leases: createDebuggerLeases({ guestFor: (projectId) => previewService.guestFor(projectId) })
})
previewService.onGuestChange((projectId) => cdpEndpoint.guestChanged(projectId))

// Each project's console log, for `preview_console`: read from the guest's
// `console-message` events (never the debugger) and cleared when the guest
// is replaced. The Console tab reads the same log; its new warnings and
// errors go to every window in throttled batches.
const guestConsoles = createGuestConsoles({
  guestFor: (projectId) => previewService.guestFor(projectId),
  push: {
    level: 'warning',
    intervalMs: CONSOLE_PUSH_INTERVAL_MS,
    emit: (batch) => {
      sendToEveryWindow(IPC_CHANNELS.previewConsoleEntries, batch)
    }
  }
})
previewService.onGuestChange((projectId) => guestConsoles.guestChanged(projectId))

// Each project's network log, for the Network tab: read from the preview
// partition's `session.webRequest` (observe-only, never the debugger; this
// module owns those events), cleared when the guest is replaced. New and
// updated entries go to every window in throttled batches.
const guestNetwork = createGuestNetwork({
  guestFor: (projectId) => previewService.guestFor(projectId),
  sessionFor: (projectId) => session.fromPartition(previewPartitionFor(projectId)),
  emit: (batch) => {
    sendToEveryWindow(IPC_CHANNELS.previewNetworkEntries, batch)
  }
})
previewService.onGuestChange((projectId) => guestNetwork.guestChanged(projectId))

// The browser menu's "Copy screenshot": `capturePage`, not the debugger, so
// it works while DevTools are open and never starts a lease.
const copyPreviewScreenshot = createScreenshotCopier({
  guestFor: (projectId) => previewService.guestFor(projectId),
  writeImage: (image) =>
    clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(image.toPNG())]) })])
})

// Element pick from the browser toolbar: main starts the guest preload's
// picker, decodes what the page sends back, keeps the latest pick per
// project for `preview_picked_element`, copies a description to the
// clipboard, and tells the windows (toolbar state and toast).
const elementPicks = createElementPicks({
  guestFor: (projectId) => previewService.guestFor(projectId),
  available: guestPreload !== null,
  copyText: (text) => clipboard.writeText(text),
  emit: (event) => {
    sendToEveryWindow(IPC_CHANNELS.previewPickEvent, event)
  },
  newActivationId: () => randomBytes(16).toString('hex')
})
previewService.onGuestChange((projectId) => elementPicks.guestChanged(projectId))

// The MCP automation tools drive a project's page with Playwright over that
// endpoint: one session per project, connected on the first tool call,
// closed after a minute without calls. Windows hear which projects are
// driven (ids only) for the titlebar indicator, on every change and after
// every page load.
const automationSessions = createAutomationSessions({
  connect: createPlaywrightConnector({
    url: (projectId) => cdpEndpoint.url(projectId),
    actionTimeoutMs: DEFAULT_ACTION_TIMEOUT_MS
  }),
  onDrivingChange: (projectIds) => {
    sendToEveryWindow(IPC_CHANNELS.mcpDrivingChanged, { projectIds })
  }
})

// dbrowser's MCP server for coding agents (`http://127.0.0.1:<port>/mcp`,
// bearer token), started once the app is ready. Its port and token persist
// in userData; tools act only on the active workspace (`mcpActiveWorkspace`,
// below, once the services exist), read from its service on every call.
const mcpServer = createMcpHttpServer({
  config: createMcpConfigStore({ filePath: join(app.getPath('userData'), MCP_CONFIG_FILE_NAME) }),
  serverInfo: { name: 'dbrowser', version: app.getVersion() },
  registerTools: (server) => {
    registerPreviewTools(server, {
      guests: () => previewService.openGuests(),
      activeWorkspace: mcpActiveWorkspace
    })
    registerAutomationTools(server, {
      openProjectIds: () => previewService.openGuests().map((guest) => guest.projectId),
      activeWorkspace: mcpActiveWorkspace,
      sessions: automationSessions
    })
    registerCaptureTools(server, {
      openProjectIds: () => previewService.openGuests().map((guest) => guest.projectId),
      activeWorkspace: mcpActiveWorkspace,
      sessions: automationSessions,
      projectRoot: async (projectId) =>
        (await projectService.getProject(projectId))?.workspaceRoot ?? null,
      consoles: guestConsoles
    })
    registerPickTools(server, {
      latest: (projectId) => elementPicks.latest(projectId),
      activeWorkspace: mcpActiveWorkspace
    })
  }
})

// Registering that server with Claude Code and Codex, only when the user
// clicks in Settings → Agent tools: main runs their CLIs (found through the
// login-shell PATH, from the home folder) with the token it keeps.
const agentRegistrations = createAgentRegistrations({
  run: runCommand,
  ready: shellEnvironmentReady,
  connection: () => mcpServer.connection(),
  env: () => process.env,
  cwd: () => app.getPath('home')
})

// Local servers: loopback HTTP servers the user started elsewhere (their own
// terminal or agent), scanned only while a window offers them. Ports held by
// dbrowser's own processes (main, renderers, GPU, utilities; not the shells
// and dev servers they spawn) and, in development, the renderer's dev server
// are never probed.
const rendererDevServerPort = is.dev ? portOfUrl(process.env['ELECTRON_RENDERER_URL']) : null
const localServerDiscovery = createLocalServerDiscovery({
  scan: createPortScanner({
    platform: process.platform,
    exec: execFileText,
    fs: nodeProcFileSystem,
    fetch: (url, init) => fetch(url, init),
    now: () => Date.now(),
    excludedPids: () => new Set([process.pid, ...app.getAppMetrics().map((metric) => metric.pid)]),
    excludedPorts: () => new Set(rendererDevServerPort === null ? [] : [rendererDevServerPort])
  }).scan
})

const projectCloneTracker = createProjectCloneTracker({
  // The project is added (deduped, persisted, pushed to windows) once git succeeds.
  addProject: (workspaceRoot) => projectService.addProject(workspaceRoot),
  // Clones run `git`; wait for the login-shell PATH so it is found.
  gitReady: shellEnvironmentReady
})

// GitHub for the pull request list. The token (Settings, GH_TOKEN /
// GITHUB_TOKEN, or `gh auth token`) stays in this process; the Settings token
// is encrypted with safeStorage in its own userData file.
const gitHubTokenStore = createGitHubTokenStore({
  directory: app.getPath('userData'),
  safeStorage
})
const gitHubCredentials = createGitHubCredentials({
  tokenStore: gitHubTokenStore,
  env: () => process.env,
  runCommand,
  // `gh` is found through the login-shell PATH.
  ready: shellEnvironmentReady
})
// One rate limiter for both clients: GraphQL and REST report their own quotas, and a pause holds for both.
const gitHubTransport = {
  fetch: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    fetch(input, init),
  rateLimit: createGitHubRateLimit()
}
const gitHubClient = createGitHubGraphQlClient(gitHubTransport)
const gitHubRestClient = createGitHubRestClient(gitHubTransport)
const gitHubViewer = createGitHubViewerCache({ client: gitHubClient })
const gitHubAuth = createGitHubAuth({
  tokenStore: gitHubTokenStore,
  credentials: gitHubCredentials,
  viewer: gitHubViewer
})
const pullRequestService = createPullRequestService({
  listProjects: () => projectService.list(),
  // The list reads only the active workspace's repository (created below).
  activeProjectId: () => activeWorkspace.get(),
  credentials: gitHubCredentials,
  resolver: createGitHubRepositoryResolver({
    runCommand,
    env: () => process.env,
    ready: shellEnvironmentReady
  }),
  client: gitHubClient,
  rest: gitHubRestClient,
  viewer: gitHubViewer
})

// The right panel's header: the project's checked-out branch, then its pull request.
const currentPullRequestService = createCurrentPullRequestService({
  getProject: (projectId) => projectService.getProject(projectId),
  branches: createGitBranchReader({
    runCommand,
    env: () => process.env,
    ready: shellEnvironmentReady
  }),
  pullRequests: pullRequestService
})

// Env vars: the projects' `.env*` files (viewed and edited, never injected),
// the app overrides and safeStorage-encrypted secrets kept in userData, and
// the global secrets every project inherits (also encrypted, in userData).
const projectEnvService = createProjectEnvService({
  resolveProject: (projectId) => projectService.getProject(projectId),
  store: createProjectEnvStore({ directory: app.getPath('userData'), safeStorage }),
  globalSecrets: createGlobalSecretsStore({ directory: app.getPath('userData'), safeStorage }),
  runCommand,
  // The gitignore check runs `git`, found through the login-shell PATH.
  ready: shellEnvironmentReady
})

// Terminals. The pty host utility process is forked on the first spawn, so
// the app pays nothing for it until a terminal opens.
const ptyHost = createPtyHostClient({
  fork: forkPtyHost,
  onHostError: (message, id) => console.warn('pty host:', message, id ?? '')
})
const terminalService = createTerminalService({
  ptyHost,
  resolveProject: (projectId) => projectService.getProject(projectId),
  // The shell gets the login-shell PATH like every other spawn.
  ready: shellEnvironmentReady,
  // The global secrets every project inherits, then the project's overrides
  // and secrets, read at each spawn (terminals and the dev server alike) and
  // applied over everything else. Vite never overwrites a variable already
  // set, so they win over `.env*` files.
  extraEnv: (projectId) => projectEnvService.spawnEnv(projectId),
  // An agent started in a project's shell finds dbrowser's MCP server (URL,
  // the terminal's project, and the token Codex reads by variable name).
  agentEnv: (projectId) => dbrowserAgentEnv(mcpServer.connection(), projectId),
  // Every window follows every terminal, like the other pushes.
  emit: (event) => {
    sendToEveryWindow(IPC_CHANNELS.terminalEvent, event)
  }
})

// Dev servers run their commands in the terminal service's command sessions,
// so their output reaches the drawer like any terminal. Running a project's
// commands needs the user's trust, remembered in userData.
const devServerService = createDevServerService({
  terminals: terminalService,
  resolveProject: (projectId) => projectService.getProject(projectId),
  inspect: (dir) => inspectProject(dir),
  trustStore: createTrustStore(join(app.getPath('userData'), TRUST_FILE_NAME), nodeTrustFs),
  probe: (url) => httpProbe(url),
  emit: (event) => {
    sendToEveryWindow(IPC_CHANNELS.devServerEvent, event)
  }
})

// The pull request reviews the windows hold unsent (they live in renderer
// memory until sent); a switch lists and closes the old workspace's.
const workspaceReviews = createWorkspaceReviews()

// The active workspace: the one project dbrowser runs at a time. A switch
// stops everything the previous workspace runs (its agent session and CDP
// leases, its browser, dev server, terminals and pull request review;
// browser storage is kept)
// and asks first when something is busy: a dev server, an agent driving
// the browser, or a terminal running a command (a shell at its prompt stops
// without asking). Relaunch restores the last workspace from the settings
// with nothing started.
const activeWorkspace = createActiveWorkspaceService({
  storage: {
    load: async () => (await settingsStore.load()).activeWorkspaceId,
    save: async (projectId) => {
      await settingsStore.update({ activeWorkspaceId: projectId })
    }
  },
  projectExists: async (projectId) => (await projectService.getProject(projectId)) !== null,
  // Runs after the switch to none finished, so the removal cleanup below
  // (overrides, secrets, browser storage) starts once the workspace stopped.
  removeProject: (projectId) => projectService.removeProject(projectId),
  running: {
    devServerRunning: (projectId) => devServerService.isRunning(projectId),
    terminals: (projectId) => terminalService.activity(projectId),
    agentDriving: (projectId) => automationSessions.drivingProjectIds().includes(projectId),
    browserOpen: (projectId) =>
      previewService.openGuests().some((guest) => guest.projectId === projectId),
    prReviewOpen: (projectId) => workspaceReviews.isOpen(projectId)
  },
  teardown: {
    automation: async (projectId) => {
      await automationSessions.closeProject(projectId)
      cdpEndpoint.guestChanged(projectId)
    },
    browser: (projectId) => {
      previewService.removeProject(projectId)
      elementPicks.removeProject(projectId)
    },
    devServer: (projectId) => devServerService.removeProject(projectId),
    terminals: (projectId) => terminalService.closeProject(projectId),
    prReview: (projectId) => workspaceReviews.close(projectId)
  }
})
// The active workspace as the MCP tools name it in their refusals.
async function mcpActiveWorkspace(): Promise<McpActiveWorkspace | null> {
  const projectId = await activeWorkspace.get()
  if (projectId === null) return null
  const project = await projectService.getProject(projectId)
  return { projectId, title: project?.title ?? projectId }
}

const providerRegistry = createProviderRegistry({
  ready: shellEnvironmentReady,
  probes: {
    claudeAgent: () => checkClaudeProviderStatus(),
    codex: () => checkCodexProviderStatus({ clientVersion: app.getVersion() })
  }
})

// Keeps the native background and the Windows/Linux controls overlay in step
// with the system appearance (and with the renderer's theme source, which
// drives nativeTheme.shouldUseDarkColors).
function syncWindowAppearance(window: BrowserWindow): void {
  if (window.isDestroyed()) return
  const { backgroundColor, titleBarOverlay } = getWindowAppearance(
    nativeTheme.shouldUseDarkColors,
    process.platform
  )
  window.setBackgroundColor(backgroundColor)
  if (titleBarOverlay) {
    try {
      window.setTitleBarOverlay(titleBarOverlay)
    } catch (cause) {
      // Throws on windows created without a titleBarOverlay.
      console.warn('Could not update the title bar overlay.', cause)
    }
  }
}

function createWindow(): void {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    ...getMainWindowChromeOptions(nativeTheme.shouldUseDarkColors, process.platform),
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // Preview guests; `webviewSecurity` gates every attach.
      webviewTag: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  const sendFullscreenState = (fullscreen: boolean): void => {
    if (mainWindow.isDestroyed()) return
    mainWindow.webContents.send(IPC_CHANNELS.windowFullscreenStateChanged, fullscreen)
  }
  // A reloaded page starts from the current agent driving state.
  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.webContents.send(IPC_CHANNELS.mcpDrivingChanged, {
      projectIds: automationSessions.drivingProjectIds()
    })
  })

  mainWindow.on('enter-full-screen', () => sendFullscreenState(true))
  mainWindow.on('leave-full-screen', () => sendFullscreenState(false))

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  const rendererUrl = is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
  const rendererFile = join(__dirname, '../renderer/index.html')

  // The window never leaves the app, its `<webview>` guests are gated and
  // hardened, and only it (on that URL) reaches the IPC handlers.
  const appUrl = rendererUrl ?? pathToFileURL(rendererFile).href
  webviewSecurity.attach(mainWindow.webContents, appUrl)
  appSenders.register(mainWindow.webContents, appUrl)

  if (rendererUrl) {
    mainWindow.loadURL(rendererUrl)
  } else {
    mainWindow.loadFile(rendererFile)
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.electron')

  // F12 toggles DevTools in development; reload, DevTools (production) and
  // zoom-out chords never reach the application menu, but do reach the page,
  // where the browser's URL bar uses them (see `hostWindowShortcuts`).
  app.on('browser-window-created', (_, window) => {
    watchHostWindowShortcuts(window.webContents, { dev: is.dev })
  })

  // Apply the last appearance before the window exists so its native
  // background matches the renderer's first paint.
  const settings = await settingsStore.load()
  nativeTheme.themeSource = settings.appearanceMode

  // Reads of a project's folder for the right panel: Changes and Checks, and All files.
  // Git is found through the login-shell PATH.
  const projectFolderReads = {
    runCommand,
    env: () => process.env,
    getProject: (projectId: string) => projectService.getProject(projectId),
    ready: shellEnvironmentReady
  }
  const localChangesService = createLocalChangesService(projectFolderReads)
  const projectFilesService = createProjectFilesService(projectFolderReads)

  registerIpcHandlers({
    ipc: trustedIpc,
    workspace: activeWorkspace,
    workspaceReviews,
    settingsStore,
    providerRegistry,
    projectService,
    projectCloneTracker,
    browseFilesystem: (input) => browseWorkspaceEntries(input),
    pickFolder: (options, owner) =>
      pickFolder({
        dialog,
        owner: owner ?? BrowserWindow.getFocusedWindow(),
        defaultPath: resolvePickFolderDefaultPath(options, homedir())
      }),
    openPath: (path) => shell.openPath(path),
    gitHubAuth,
    pullRequests: pullRequestService,
    currentPullRequest: currentPullRequestService,
    openExternal: (url) => shell.openExternal(url),
    terminals: terminalService,
    openSetupTerminal: (input) => openProviderSetupTerminal(terminalService, input),
    openAgentTerminal: (input) =>
      openAgentTerminal(
        {
          terminals: terminalService,
          whileActive: (projectId, run) => activeWorkspace.whileActive(projectId, run)
        },
        input
      ),
    devServers: devServerService,
    localChanges: localChangesService,
    projectFiles: projectFilesService,
    preview: previewService,
    copyPreviewScreenshot,
    previewPick: elementPicks,
    previewConsole: guestConsoles,
    previewNetwork: guestNetwork,
    projectEnv: projectEnvService,
    localServers: localServerDiscovery,
    mcp: {
      status: () => mcpServer.status(),
      regenerateToken: () => mcpServer.regenerateToken(),
      agents: agentRegistrations
    }
  })

  // A failed start is logged and reported as `failed`; it never throws.
  void mcpServer.start()

  nativeTheme.on('updated', () => {
    for (const window of BrowserWindow.getAllWindows()) {
      syncWindowAppearance(window)
    }
  })

  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when the last window closes, on every platform. On macOS too: a
// windowless dbrowser would keep shells and dev servers running unseen.
app.on('window-all-closed', () => {
  app.quit()
})

// A running `git clone` would outlive the app; end it (git removes its partial checkout).
// Local server polling stops too, the agent's Playwright sessions close (so
// their debuggers detach), then every CDP client is disconnected, and the MCP
// server stops listening.
app.on('will-quit', () => {
  projectCloneTracker.dispose()
  localServerDiscovery.dispose()
  guestConsoles.dispose()
  guestNetwork.dispose()
  void automationSessions.closeAll().finally(() => cdpEndpoint.close())
  void mcpServer.close()
})

// Shells and dev servers would outlive the app too. Quitting waits for them:
// the first will-quit is cancelled, every dev server's process group gets
// SIGTERM and then SIGKILL (once its leader exited, or after a 3 s grace
// period), every terminal gets SIGHUP (SIGKILL after 1 s, given up after
// another 1 s), then the pty host is killed and the quit runs again. The
// group SIGKILL is sent before the pty host goes away, which is the only
// process able to deliver it. The pty host is killed even when stopping them
// timed out, which ends any shell left. The 8 s guard covers the worst case
// (3 s + 2 s) with room for the pty host round trips.
app.on(
  'will-quit',
  createQuitGuard({
    stop: async () => {
      await devServerService.stopAll()
      await terminalService.disposeAll()
    },
    quit: () => {
      ptyHost.dispose()
      app.quit()
    },
    timeoutMs: 8_000,
    onError: (cause) => console.warn('Could not stop every terminal.', cause)
  })
)

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
