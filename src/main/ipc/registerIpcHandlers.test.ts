import { beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  listeners: new Map<string, (event: unknown, ...args: unknown[]) => void>(),
  nativeTheme: { themeSource: 'system' as string },
  windows: [] as Array<{ isDestroyed: () => boolean; webContents: { send: unknown } }>
}))

vi.mock('electron', () => ({
  app: { getName: () => 'dbrowser', getVersion: () => '1.0.0' },
  BrowserWindow: { fromWebContents: () => null, getAllWindows: () => electron.windows },
  nativeTheme: electron.nativeTheme
}))

import {
  DEFAULT_CLIENT_SETTINGS,
  IPC_CHANNELS,
  type ClientSettings,
  type GitHubAuthStatus,
  type Project,
  type PullRequestDetailResponse,
  type PullRequestDiffResponse,
  type PullRequestViewedFilesResponse,
  type PullRequestListResponse,
  type ServerProvider,
  type TerminalSnapshot,
  type WorkspaceSwitchPreview
} from '@shared/contracts'
import type { DevServerSnapshot } from '@shared/contracts/devServer'
import type { CurrentPullRequestResponse } from '@shared/contracts/currentPullRequest'
import type {
  LocalChangesResponse,
  LocalFilePatchResponse,
  LocalGitStatusResponse
} from '@shared/contracts/localChanges'
import type { ProjectFileResponse, ProjectFilesResponse } from '@shared/contracts/projectFiles'
import type { PullRequestReviewThreadsResponse } from '@shared/contracts/pullRequestReviewThreads'
import type { LocalServersSnapshot } from '@shared/contracts/localServers'
import type { McpAgentRegistration, McpServerStatus } from '@shared/contracts/mcp'
import { detachedPreviewState } from '@shared/contracts/preview'
import type { GlobalEnvSnapshot, ProjectEnvSnapshot } from '@shared/contracts/projectEnv'
import type { ProjectCloneSnapshot } from '@shared/contracts/projectClone'
import type { ProjectCloneTracker } from '../projects/clone/projectCloneTracker'
import type { ProjectService } from '../projects/projectService'
import type { ProviderRegistry } from '../providers/providerRegistry'
import type { SettingsStore } from '../settings/settingsStore'
import { createWorkspaceReviews, type WorkspaceReviews } from '../workspace/workspaceReviews'
import { registerIpcHandlers, type IpcHandlerDependencies } from './registerIpcHandlers'
import { createTrustedIpc } from './trustedIpc'

const SWITCH_PREVIEW: WorkspaceSwitchPreview = {
  from: 'project-1',
  to: 'project-2',
  closes: ['devServer', 'browser'],
  blockers: ['devServer'],
  needsConfirm: true
}

const NOW = new Date('2026-10-14T12:00:00.000Z')

function send(channel: string, ...args: unknown[]): void {
  const listener = electron.listeners.get(channel)
  if (!listener) throw new Error(`No listener for ${channel}`)
  listener({}, ...args)
}

function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const handler = electron.handlers.get(channel)
  if (!handler) throw new Error(`No handler for ${channel}`)
  return Promise.resolve().then(() => handler({}, ...args))
}

const LOCAL_CHANGES: LocalChangesResponse = {
  ok: true,
  branch: 'feature',
  defaultBranch: 'main',
  defaultBranchRef: 'origin/main',
  mergeBase: 'abc123',
  files: [],
  fetchedAt: NOW.toISOString()
}

const LOCAL_GIT_STATUS: LocalGitStatusResponse = {
  ok: true,
  branch: 'feature',
  upstream: 'origin/feature',
  uncommittedFiles: 2,
  unpushedCommits: 1,
  fetchedAt: NOW.toISOString()
}

const LOCAL_FILE_PATCH: LocalFilePatchResponse = {
  ok: true,
  path: 'src/app.ts',
  previousPath: null,
  status: 'modified',
  patch: 'diff --git a/src/app.ts b/src/app.ts\n',
  binary: false,
  tooLarge: false,
  fetchedAt: NOW.toISOString()
}

const CURRENT_PULL_REQUEST: CurrentPullRequestResponse = {
  ok: true,
  branch: 'feature',
  repository: 'acme/app',
  pullRequest: null,
  fetchedAt: NOW.toISOString()
}

const PROJECT_FILES: ProjectFilesResponse = {
  ok: true,
  files: ['src/app.ts'],
  truncated: false,
  fetchedAt: NOW.toISOString()
}

const PROJECT_FILE: ProjectFileResponse = {
  ok: true,
  path: 'src/app.ts',
  size: 4,
  content: { kind: 'text', text: 'app\n' },
  fetchedAt: NOW.toISOString()
}

const PROJECT: Project = {
  id: 'project-1',
  title: 'app',
  workspaceRoot: '/repo/app',
  createdAt: NOW.toISOString(),
  lastOpenedAt: NOW.toISOString()
}

let updates: Array<Partial<ClientSettings>>
let registry: ProviderRegistry
let projectListeners: Array<(projects: Project[]) => void>
let projectService: ProjectService
let cloneListeners: Array<(clones: ProjectCloneSnapshot[]) => void>
let projectCloneTracker: ProjectCloneTracker
let deps: IpcHandlerDependencies
let gitHubAuth: IpcHandlerDependencies['gitHubAuth']
let pullRequests: IpcHandlerDependencies['pullRequests']
let currentPullRequest: IpcHandlerDependencies['currentPullRequest']
let openExternal: IpcHandlerDependencies['openExternal']
let terminals: IpcHandlerDependencies['terminals']
let devServers: IpcHandlerDependencies['devServers']
let localChanges: IpcHandlerDependencies['localChanges']
let projectFiles: IpcHandlerDependencies['projectFiles']
let preview: IpcHandlerDependencies['preview']
let projectEnv: IpcHandlerDependencies['projectEnv']
let openSetupTerminal: IpcHandlerDependencies['openSetupTerminal']
let openAgentTerminal: IpcHandlerDependencies['openAgentTerminal']
let localServers: IpcHandlerDependencies['localServers']
let mcp: IpcHandlerDependencies['mcp']
let workspace: IpcHandlerDependencies['workspace']
let workspaceListeners: Array<(projectId: string | null) => void>
let workspaceReviews: WorkspaceReviews
let copyPreviewScreenshot: ReturnType<typeof vi.fn<IpcHandlerDependencies['copyPreviewScreenshot']>>
let previewPick: {
  start: ReturnType<typeof vi.fn<IpcHandlerDependencies['previewPick']['start']>>
  cancel: ReturnType<typeof vi.fn<IpcHandlerDependencies['previewPick']['cancel']>>
}
// The Console tab's read.
let previewConsole: {
  read: ReturnType<typeof vi.fn<IpcHandlerDependencies['previewConsole']['read']>>
}
const CONSOLE_ERROR = {
  seq: 4,
  level: 'error' as const,
  text: 'Uncaught Error: boom',
  source: 'http://127.0.0.1:5173/app.js',
  line: 3,
  timestamp: 1_700_000_000_000
}
let previewNetwork: {
  read: ReturnType<typeof vi.fn<IpcHandlerDependencies['previewNetwork']['read']>>
}

const PROJECT_ENV: ProjectEnvSnapshot = {
  projectId: 'project-1',
  files: [],
  overrides: [],
  secrets: [{ key: 'TOKEN' }],
  secretsAvailable: true,
  inheritedKeys: [{ key: 'NPM_TOKEN', overridden: false }]
}

const GLOBAL_ENV: GlobalEnvSnapshot = { secrets: [{ key: 'NPM_TOKEN' }], secretsAvailable: true }

const DEV_SERVER: DevServerSnapshot = {
  projectId: 'project-1',
  terminalId: 'dev-0123456789abcdef',
  state: { status: 'idle' },
  plan: null,
  problem: { code: 'NOT_VITE', message: 'Not a Vite project.' },
  trusted: false
}

const PREVIEW_STATE = detachedPreviewState('project-1')
const MCP_STATUS: McpServerStatus = {
  state: 'running',
  url: 'http://127.0.0.1:48123/mcp',
  port: 48123
}

const AGENT_REGISTRATION: McpAgentRegistration = {
  agent: 'claude',
  state: 'registered',
  registeredUrl: 'http://127.0.0.1:48123/mcp'
}

const PREVIEW_PARTITION = 'persist:dbrowser-preview-0123456789abcdef'

const TERMINAL: TerminalSnapshot = {
  terminalId: 'term-1',
  projectId: PROJECT.id,
  status: 'running',
  pid: 42,
  shell: '/bin/zsh',
  history: '',
  exitCode: null,
  signal: null,
  createdAt: NOW.toISOString()
}

const SETUP_TERMINAL: TerminalSnapshot = {
  ...TERMINAL,
  terminalId: 'setup-codex',
  projectId: ''
}

const AGENT_TERMINAL: TerminalSnapshot = {
  ...TERMINAL,
  terminalId: 'agent-claude'
}

const PROVIDER: ServerProvider = {
  provider: 'codex',
  displayName: 'Codex',
  installed: true,
  version: '1.0.0',
  status: 'ready',
  auth: { status: 'authenticated' },
  message: null,
  checkedAt: NOW.toISOString()
}

const AUTH_STATUS: GitHubAuthStatus = { source: 'settings', login: 'bilal', canStoreToken: true }
const DETAIL_RESPONSE: PullRequestDetailResponse = {
  ok: false,
  error: { kind: 'not_found', message: 'This pull request does not belong to the project.' }
}

const DIFF_RESPONSE: PullRequestDiffResponse = {
  ok: false,
  error: { kind: 'too_large', message: "This pull request's changes are too large to show here." }
}

const VIEWED_RESPONSE: PullRequestViewedFilesResponse = {
  ok: false,
  error: { kind: 'auth_required', message: 'Connect GitHub to mark files as viewed.' }
}

const THREADS_RESPONSE: PullRequestReviewThreadsResponse = {
  ok: false,
  error: { kind: 'auth_required', message: 'Connect GitHub to read review conversations.' }
}

const LIST_RESPONSE: PullRequestListResponse = {
  ok: true,
  result: {
    entries: [],
    viewers: {},
    errors: [],
    truncated: false,
    projectCount: 1,
    repositoryCount: 1,
    fetchedAt: NOW.toISOString()
  }
}

const CLONE: ProjectCloneSnapshot = {
  cloneId: 'clone-1',
  remoteUrl: 'https://github.com/octocat/app.git',
  destinationPath: '/repo/app',
  phase: 'running',
  stage: 'connecting',
  percent: null,
  detail: null,
  error: null,
  projectId: null,
  startedAt: NOW.toISOString(),
  endedAt: null,
  sequence: 1
}

beforeEach(() => {
  electron.handlers.clear()
  electron.listeners.clear()
  electron.nativeTheme.themeSource = 'system'
  updates = []
  const settingsStore: SettingsStore = {
    filePath: '/tmp/settings.json',
    load: async () => DEFAULT_CLIENT_SETTINGS,
    get: () => DEFAULT_CLIENT_SETTINGS,
    update: async (patch) => {
      updates.push(patch)
      return { ...DEFAULT_CLIENT_SETTINGS, ...patch }
    }
  }
  registry = {
    getProviders: vi.fn(async () => []),
    refreshProviders: vi.fn(async () => []),
    refreshProvider: vi.fn(async () => PROVIDER)
  }
  projectListeners = []
  electron.windows = []
  projectService = {
    list: vi.fn(async () => [PROJECT]),
    getProject: vi.fn(async (id: string) => (id === PROJECT.id ? PROJECT : null)),
    addProject: vi.fn(async () => ({ created: true, project: PROJECT })),
    createNewProject: vi.fn(async () => ({ created: true, project: PROJECT, warning: null })),
    removeProject: vi.fn(async () => true),
    openProject: vi.fn(async () => PROJECT),
    subscribe: (listener) => {
      projectListeners.push(listener)
      return () => undefined
    }
  }
  cloneListeners = []
  projectCloneTracker = {
    start: vi.fn(async () => CLONE),
    cancel: vi.fn(async () => true),
    retry: vi.fn(async () => true),
    dismiss: vi.fn(() => true),
    list: vi.fn(() => [CLONE]),
    subscribe: (listener) => {
      cloneListeners.push(listener)
      return () => undefined
    },
    whenSettled: vi.fn(async () => undefined),
    dispose: vi.fn()
  }
  gitHubAuth = {
    status: vi.fn(async () => AUTH_STATUS),
    setToken: vi.fn(async () => AUTH_STATUS),
    clearToken: vi.fn(async () => ({ source: 'none', canStoreToken: true }) as const)
  }
  pullRequests = {
    list: vi.fn(async () => LIST_RESPONSE),
    detail: vi.fn(async () => DETAIL_RESPONSE),
    diff: vi.fn(async () => DIFF_RESPONSE),
    viewedFiles: vi.fn(async () => VIEWED_RESPONSE),
    setFilesViewed: vi.fn(async () => ({ ok: true }) as const),
    reviewThreads: vi.fn(async () => THREADS_RESPONSE),
    replyToReviewThread: vi.fn(async () => ({ ok: true }) as const),
    setReviewThreadResolved: vi.fn(async () => ({ ok: true }) as const),
    submitReview: vi.fn(async () => ({ ok: true, state: 'APPROVED' }) as const),
    merge: vi.fn(async () => ({ ok: true, sha: 'd'.repeat(40) }) as const)
  }
  currentPullRequest = { current: vi.fn(async () => CURRENT_PULL_REQUEST) }
  openExternal = vi.fn(async () => undefined)
  terminals = {
    open: vi.fn(async () => TERMINAL),
    write: vi.fn(() => true),
    resize: vi.fn(() => true),
    close: vi.fn(async () => true),
    list: vi.fn(() => [])
  }
  localChanges = {
    changes: vi.fn(async () => LOCAL_CHANGES),
    status: vi.fn(async () => LOCAL_GIT_STATUS),
    filePatch: vi.fn(async () => LOCAL_FILE_PATCH)
  }
  projectFiles = {
    files: vi.fn(async () => PROJECT_FILES),
    readFile: vi.fn(async () => PROJECT_FILE)
  }
  devServers = {
    get: vi.fn(async () => DEV_SERVER),
    trust: vi.fn(async () => DEV_SERVER),
    start: vi.fn(async () => DEV_SERVER),
    stop: vi.fn(async () => DEV_SERVER)
  }
  preview = {
    register: vi.fn(async () => PREVIEW_STATE),
    getState: vi.fn(() => PREVIEW_STATE),
    partition: vi.fn(() => PREVIEW_PARTITION),
    navigate: vi.fn(async () => PREVIEW_STATE),
    goBack: vi.fn(async () => PREVIEW_STATE),
    goForward: vi.fn(async () => PREVIEW_STATE),
    reload: vi.fn(async () => PREVIEW_STATE),
    hardReload: vi.fn(async () => PREVIEW_STATE),
    zoomIn: vi.fn(async () => PREVIEW_STATE),
    zoomOut: vi.fn(async () => PREVIEW_STATE),
    resetZoom: vi.fn(async () => PREVIEW_STATE),
    openDevTools: vi.fn(async () => PREVIEW_STATE)
  }
  projectEnv = {
    get: vi.fn(async () => PROJECT_ENV),
    setFileValue: vi.fn(async () => PROJECT_ENV),
    setOverrides: vi.fn(async () => PROJECT_ENV),
    setSecret: vi.fn(async () => PROJECT_ENV),
    deleteSecret: vi.fn(async () => PROJECT_ENV),
    revealSecret: vi.fn(async () => 'dummy-secret'),
    getGlobal: vi.fn(async () => GLOBAL_ENV),
    setGlobalSecret: vi.fn(async () => GLOBAL_ENV),
    deleteGlobalSecret: vi.fn(async () => GLOBAL_ENV),
    revealGlobalSecret: vi.fn(async () => 'dummy-global')
  }
  openSetupTerminal = vi.fn(async () => SETUP_TERMINAL)
  openAgentTerminal = vi.fn(async () => AGENT_TERMINAL)
  localServers = { retain: vi.fn(), release: vi.fn(), drop: vi.fn() }
  mcp = {
    status: vi.fn(() => MCP_STATUS),
    regenerateToken: vi.fn(async () => MCP_STATUS),
    agents: {
      status: vi.fn(async () => [AGENT_REGISTRATION]),
      apply: vi.fn(async () => ({ ok: true, registration: AGENT_REGISTRATION }))
    }
  }
  workspaceListeners = []
  workspace = {
    get: vi.fn(async () => 'project-1'),
    busy: vi.fn(async () => ({ activeProjectId: 'project-1', busy: ['devServer' as const] })),
    preview: vi.fn(async () => SWITCH_PREVIEW),
    switchTo: vi.fn(async (projectId: string | null) => ({
      activeProjectId: projectId,
      failures: []
    })),
    removeWorkspace: vi.fn(async () => true),
    whileActive: async <T>(projectId: string, run: () => Promise<T>): Promise<T | null> =>
      projectId === 'project-1' ? run() : null,
    subscribe: (listener) => {
      workspaceListeners.push(listener)
      return () => undefined
    }
  }
  workspaceReviews = createWorkspaceReviews()
  copyPreviewScreenshot = vi.fn(async () => ({ ok: true as const, width: 800, height: 600 }))
  previewPick = { start: vi.fn(async () => undefined), cancel: vi.fn(() => true) }
  previewConsole = {
    read: vi.fn(() => ({ entries: [CONSOLE_ERROR], cursor: 7, more: false, dropped: 1 }))
  }
  previewNetwork = {
    read: vi.fn(() => ({ entries: [], cursor: 3, more: false, dropped: 0 }))
  }
  // The sender check is `trustedIpc`'s (tested there); these tests call the handlers directly.
  const ipc: IpcHandlerDependencies['ipc'] = {
    handle: (channel, handler) => {
      electron.handlers.set(channel, handler as (event: unknown, ...args: unknown[]) => unknown)
    },
    on: (channel, listener) => {
      electron.listeners.set(channel, listener as (event: unknown, ...args: unknown[]) => void)
    },
    onSync: (channel, listener) => {
      electron.listeners.set(channel, listener as (event: unknown, ...args: unknown[]) => void)
    }
  }
  deps = {
    ipc,
    workspace,
    workspaceReviews,
    copyPreviewScreenshot,
    previewPick,
    previewConsole,
    previewNetwork,
    mcp,
    localServers,
    terminals,
    openSetupTerminal,
    openAgentTerminal,
    devServers,
    localChanges,
    projectFiles,
    preview,
    projectEnv,
    settingsStore,
    gitHubAuth,
    pullRequests,
    currentPullRequest,
    openExternal,
    providerRegistry: registry,
    projectService,
    projectCloneTracker,
    browseFilesystem: vi.fn(async () => ({ parentPath: '/repo', entries: [] })),
    pickFolder: vi.fn(async () => '/picked'),
    openPath: vi.fn(async () => ''),
    now: () => NOW
  }
  registerIpcHandlers(deps)
})

/** A webContents with just what the local server handlers use. */
function fakeSender(id: number): {
  id: number
  destroyed: boolean
  isDestroyed: () => boolean
  send: ReturnType<typeof vi.fn>
  on: (event: string, listener: (...args: unknown[]) => void) => void
  once: (event: string, listener: (...args: unknown[]) => void) => void
  emit: (event: string, ...args: unknown[]) => void
  listenerCount: () => number
} {
  const listeners: Array<{ event: string; listener: (...args: unknown[]) => void; once: boolean }> =
    []
  const sender = {
    id,
    destroyed: false,
    isDestroyed: () => sender.destroyed,
    send: vi.fn(),
    on: (event: string, listener: (...args: unknown[]) => void) => {
      listeners.push({ event, listener, once: false })
    },
    once: (event: string, listener: (...args: unknown[]) => void) => {
      listeners.push({ event, listener, once: true })
    },
    emit: (event: string, ...args: unknown[]) => {
      for (const entry of [...listeners]) {
        if (entry.event !== event) continue
        if (entry.once) listeners.splice(listeners.indexOf(entry), 1)
        entry.listener(...args)
      }
    },
    listenerCount: () => listeners.length
  }
  return sender
}

function invokeFrom(sender: unknown, channel: string, ...args: unknown[]): Promise<unknown> {
  const handler = electron.handlers.get(channel)
  if (!handler) throw new Error(`No handler for ${channel}`)
  return Promise.resolve().then(() => handler({ sender }, ...args))
}

function sendFrom(sender: unknown, channel: string, ...args: unknown[]): void {
  const listener = electron.listeners.get(channel)
  if (!listener) throw new Error(`No listener for ${channel}`)
  listener({ sender }, ...args)
}

const LOCAL_SERVERS: LocalServersSnapshot = {
  servers: [
    { host: 'localhost', port: 5173, url: 'http://localhost:5173', processName: 'node', pid: 4 }
  ],
  scannedAt: NOW.toISOString()
}

describe('registerIpcHandlers', () => {
  it('retains local server discovery per window and pushes to that window', async () => {
    const sender = fakeSender(3)
    await invokeFrom(sender, IPC_CHANNELS.localServersRetain, { cwd: '/' })
    expect(localServers.retain).toHaveBeenCalledWith(3, expect.any(Function))
    const deliver = vi.mocked(localServers.retain).mock.calls[0]?.[1]
    deliver?.(LOCAL_SERVERS)
    expect(sender.send).toHaveBeenCalledWith(IPC_CHANNELS.localServersChanged, LOCAL_SERVERS)

    sender.destroyed = true
    deliver?.(LOCAL_SERVERS)
    expect(sender.send).toHaveBeenCalledTimes(1)

    await invokeFrom(sender, IPC_CHANNELS.localServersRelease)
    expect(localServers.release).toHaveBeenCalledWith(3)
  })

  it('drops a window’s retains when it reloads, crashes or goes away', async () => {
    const sender = fakeSender(5)
    await invokeFrom(sender, IPC_CHANNELS.localServersRetain)
    await invokeFrom(sender, IPC_CHANNELS.localServersRetain)
    const watchers = sender.listenerCount()

    sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    sender.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
    expect(localServers.drop).not.toHaveBeenCalled()

    sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    sender.emit('render-process-gone', {}, { reason: 'crashed' })
    sender.emit('destroyed')
    expect(vi.mocked(localServers.drop).mock.calls).toEqual([[5], [5], [5]])

    // The window is watched once, however often it retains.
    expect(watchers).toBe(3)
  })

  it('applies and persists a valid theme source', async () => {
    await invoke(IPC_CHANNELS.setThemeSource, 'light')

    expect(electron.nativeTheme.themeSource).toBe('light')
    expect(updates).toEqual([{ appearanceMode: 'light' }])
  })

  it('does not rewrite an unchanged appearance mode', async () => {
    await invoke(IPC_CHANNELS.setThemeSource, DEFAULT_CLIENT_SETTINGS.appearanceMode)

    expect(electron.nativeTheme.themeSource).toBe(DEFAULT_CLIENT_SETTINGS.appearanceMode)
    expect(updates).toEqual([])
  })

  it('rejects an invalid theme source without persisting it', async () => {
    await expect(invoke(IPC_CHANNELS.setThemeSource, 'plum')).rejects.toThrow(
      'Invalid theme source'
    )
    expect(electron.nativeTheme.themeSource).toBe('system')
    expect(updates).toEqual([])
  })

  it('stamps onboarding completion with the current time and resets it', async () => {
    await expect(invoke(IPC_CHANNELS.setOnboardingCompleted, true)).resolves.toMatchObject({
      onboardingCompletedAt: NOW.toISOString()
    })
    await expect(invoke(IPC_CHANNELS.setOnboardingCompleted, false)).resolves.toMatchObject({
      onboardingCompletedAt: null
    })
  })

  it('rejects a non-boolean onboarding state', async () => {
    await expect(invoke(IPC_CHANNELS.setOnboardingCompleted, 'yes')).rejects.toThrow(
      'Invalid onboarding state'
    )
    expect(updates).toEqual([])
  })

  it('reads settings and delegates provider calls to the registry', async () => {
    await expect(invoke(IPC_CHANNELS.getClientSettings)).resolves.toEqual(DEFAULT_CLIENT_SETTINGS)
    await invoke(IPC_CHANNELS.getProviders)
    await invoke(IPC_CHANNELS.refreshProviders)

    expect(registry.getProviders).toHaveBeenCalledTimes(1)
    expect(registry.refreshProviders).toHaveBeenCalledTimes(1)
  })

  it('re-probes one decoded provider', async () => {
    await expect(
      invoke(IPC_CHANNELS.refreshProvider, { provider: 'codex', binary: '/tmp/x' })
    ).resolves.toEqual(PROVIDER)
    expect(registry.refreshProvider).toHaveBeenCalledWith('codex')

    await expect(invoke(IPC_CHANNELS.refreshProvider, { provider: 'gemini' })).rejects.toThrow(
      'Invalid provider refresh input'
    )
    expect(registry.refreshProvider).toHaveBeenCalledTimes(1)
  })

  it('lists, adds and opens projects through the project service', async () => {
    await expect(invoke(IPC_CHANNELS.listProjects)).resolves.toEqual([PROJECT])
    await expect(invoke(IPC_CHANNELS.addProject, '~/code/app')).resolves.toEqual({
      created: true,
      project: PROJECT
    })
    await expect(invoke(IPC_CHANNELS.openProject, PROJECT.id)).resolves.toEqual(PROJECT)

    expect(projectService.addProject).toHaveBeenCalledWith('~/code/app')
    expect(projectService.openProject).toHaveBeenCalledWith(PROJECT.id)
  })

  it('removes projects through the active workspace, which stops it first when active', async () => {
    await expect(invoke(IPC_CHANNELS.removeProject, PROJECT.id)).resolves.toBe(true)

    expect(workspace.removeWorkspace).toHaveBeenCalledWith(PROJECT.id)
    expect(projectService.removeProject).not.toHaveBeenCalled()
  })

  it('validates and forwards new project requests', async () => {
    await expect(
      invoke(IPC_CHANNELS.createNewProject, { name: 'App', parentPath: '~/projects' })
    ).resolves.toEqual({ created: true, project: PROJECT, warning: null })
    expect(projectService.createNewProject).toHaveBeenCalledWith({
      name: 'App',
      parentPath: '~/projects'
    })

    await expect(invoke(IPC_CHANNELS.createNewProject, { name: 'App' })).rejects.toThrow(
      'Invalid new project input'
    )
    await expect(invoke(IPC_CHANNELS.createNewProject, 'App')).rejects.toThrow(
      'Invalid new project input'
    )
    expect(projectService.createNewProject).toHaveBeenCalledTimes(1)
  })

  it('rejects malformed project arguments', async () => {
    await expect(invoke(IPC_CHANNELS.addProject, 42)).rejects.toThrow('Invalid project path')
    await expect(invoke(IPC_CHANNELS.removeProject, null)).rejects.toThrow('Invalid project id')
    await expect(invoke(IPC_CHANNELS.openProject, {})).rejects.toThrow('Invalid project id')
    await expect(invoke(IPC_CHANNELS.revealProject, 1)).rejects.toThrow('Invalid project id')
    expect(projectService.addProject).not.toHaveBeenCalled()
  })

  it('reveals only known projects in the file manager', async () => {
    await invoke(IPC_CHANNELS.revealProject, PROJECT.id)
    expect(deps.openPath).toHaveBeenCalledWith(PROJECT.workspaceRoot)

    await expect(invoke(IPC_CHANNELS.revealProject, 'missing')).rejects.toThrow('Project not found')
    vi.mocked(deps.openPath).mockResolvedValueOnce('No application can open it')
    await expect(invoke(IPC_CHANNELS.revealProject, PROJECT.id)).rejects.toThrow(
      'No application can open it'
    )
  })

  it('pushes project list changes to every open window', () => {
    const send = vi.fn()
    const destroyedSend = vi.fn()
    electron.windows = [
      { isDestroyed: () => false, webContents: { send } },
      { isDestroyed: () => true, webContents: { send: destroyedSend } }
    ]

    for (const listener of projectListeners) listener([PROJECT])

    expect(send).toHaveBeenCalledWith(IPC_CHANNELS.projectsChanged, [PROJECT])
    expect(destroyedSend).not.toHaveBeenCalled()
  })

  it('validates and forwards filesystem browse requests', async () => {
    await expect(
      invoke(IPC_CHANNELS.browseFilesystem, { partialPath: '~/', cwd: '/repo' })
    ).resolves.toEqual({ parentPath: '/repo', entries: [] })
    expect(deps.browseFilesystem).toHaveBeenCalledWith({ partialPath: '~/', cwd: '/repo' })

    await expect(invoke(IPC_CHANNELS.browseFilesystem, { partialPath: 3 })).rejects.toThrow(
      'Invalid browse input'
    )
    await expect(
      invoke(IPC_CHANNELS.browseFilesystem, { partialPath: '~/', cwd: 3 })
    ).rejects.toThrow('Invalid browse input')
  })

  it('opens the folder picker with a sanitized initial path', async () => {
    await expect(invoke(IPC_CHANNELS.pickFolder, { initialPath: '~/code' })).resolves.toBe(
      '/picked'
    )
    await invoke(IPC_CHANNELS.pickFolder)
    await invoke(IPC_CHANNELS.pickFolder, { initialPath: 5 })

    expect(vi.mocked(deps.pickFolder).mock.calls.map((call) => call[0])).toEqual([
      { initialPath: '~/code' },
      undefined,
      undefined
    ])
  })

  it('validates and forwards clone requests to the clone tracker', async () => {
    await expect(
      invoke(IPC_CHANNELS.startProjectClone, { remoteUrl: 'octocat/app', parentPath: '~/projects' })
    ).resolves.toEqual(CLONE)
    expect(projectCloneTracker.start).toHaveBeenCalledWith({
      remoteUrl: 'octocat/app',
      parentPath: '~/projects'
    })
    await expect(invoke(IPC_CHANNELS.startProjectClone, { remoteUrl: 1 })).rejects.toThrow(
      'Invalid clone input'
    )
    await expect(invoke(IPC_CHANNELS.startProjectClone, 'octocat/app')).rejects.toThrow(
      'Invalid clone input'
    )
    expect(projectCloneTracker.start).toHaveBeenCalledTimes(1)

    await expect(invoke(IPC_CHANNELS.listProjectClones)).resolves.toEqual([CLONE])
    await expect(invoke(IPC_CHANNELS.cancelProjectClone, 'clone-1')).resolves.toBe(true)
    await expect(invoke(IPC_CHANNELS.retryProjectClone, 'clone-1')).resolves.toBe(true)
    await expect(invoke(IPC_CHANNELS.dismissProjectClone, 'clone-1')).resolves.toBe(true)
    expect(projectCloneTracker.cancel).toHaveBeenCalledWith('clone-1')
    expect(projectCloneTracker.retry).toHaveBeenCalledWith('clone-1')
    expect(projectCloneTracker.dismiss).toHaveBeenCalledWith('clone-1')

    await expect(invoke(IPC_CHANNELS.cancelProjectClone, 7)).rejects.toThrow('Invalid clone id')
    await expect(invoke(IPC_CHANNELS.retryProjectClone, '')).rejects.toThrow('Invalid clone id')
    await expect(invoke(IPC_CHANNELS.dismissProjectClone, null)).rejects.toThrow('Invalid clone id')
  })

  it('pushes clone snapshots to every open window', () => {
    const send = vi.fn()
    electron.windows = [{ isDestroyed: () => false, webContents: { send } }]

    for (const listener of cloneListeners) listener([CLONE])

    expect(send).toHaveBeenCalledWith(IPC_CHANNELS.projectClonesChanged, [CLONE])
  })

  it('reports the GitHub credential without ever returning a token', async () => {
    const status = await invoke(IPC_CHANNELS.getGitHubAuthStatus)
    expect(status).toEqual(AUTH_STATUS)

    const saved = await invoke(IPC_CHANNELS.setGitHubToken, 'ghp_secret123')
    expect(gitHubAuth.setToken).toHaveBeenCalledWith('ghp_secret123')
    expect(JSON.stringify(saved)).not.toContain('ghp_secret123')

    await expect(invoke(IPC_CHANNELS.clearGitHubToken)).resolves.toEqual({
      source: 'none',
      canStoreToken: true
    })
    await expect(invoke(IPC_CHANNELS.setGitHubToken, 42)).rejects.toThrow('Invalid token')
    await expect(invoke(IPC_CHANNELS.setGitHubToken, 'x'.repeat(2000))).rejects.toThrow(
      'Invalid token'
    )
  })

  it('lists pull requests from a checked input, and refresh bypasses the cache', async () => {
    await expect(
      invoke(IPC_CHANNELS.listPullRequests, { state: 'open', query: 'sidebar' })
    ).resolves.toEqual(LIST_RESPONSE)
    expect(pullRequests.list).toHaveBeenCalledWith({ state: 'open', query: 'sidebar' })

    await invoke(IPC_CHANNELS.refreshPullRequests, { state: 'merged', background: true })
    expect(pullRequests.list).toHaveBeenLastCalledWith(
      { state: 'merged', background: false },
      { refresh: true }
    )

    await expect(invoke(IPC_CHANNELS.listPullRequests, { state: 'nope' })).rejects.toThrow(
      'Invalid pull request state'
    )
    await expect(invoke(IPC_CHANNELS.refreshPullRequests, null)).rejects.toThrow(TypeError)
  })

  it("reads the current branch's pull request for a decoded project id only", async () => {
    expect(IPC_CHANNELS.getCurrentPullRequest).toBe('desktop:get-current-pull-request')
    await expect(
      invoke(IPC_CHANNELS.getCurrentPullRequest, {
        projectId: PROJECT.id,
        refresh: true,
        workspaceRoot: '/'
      })
    ).resolves.toEqual(CURRENT_PULL_REQUEST)
    expect(currentPullRequest.current).toHaveBeenCalledWith({
      projectId: PROJECT.id,
      refresh: true
    })
    await invoke(IPC_CHANNELS.getCurrentPullRequest, { projectId: PROJECT.id })
    expect(currentPullRequest.current).toHaveBeenLastCalledWith({ projectId: PROJECT.id })
    await expect(invoke(IPC_CHANNELS.getCurrentPullRequest, { projectId: 7 })).rejects.toThrow(
      'Invalid current pull request input'
    )
    await expect(
      invoke(IPC_CHANNELS.getCurrentPullRequest, { projectId: PROJECT.id, refresh: 'yes' })
    ).rejects.toThrow(TypeError)
    expect(currentPullRequest.current).toHaveBeenCalledTimes(2)
  })

  it('reads a pull request detail from a checked input only', async () => {
    await expect(
      invoke(IPC_CHANNELS.getPullRequestDetail, {
        projectId: PROJECT.id,
        repository: 'acme/web',
        number: 7,
        token: 'ignored'
      })
    ).resolves.toEqual(DETAIL_RESPONSE)
    expect(pullRequests.detail).toHaveBeenCalledWith({
      projectId: PROJECT.id,
      repository: 'acme/web',
      number: 7
    })
    await expect(
      invoke(IPC_CHANNELS.getPullRequestDetail, {
        projectId: PROJECT.id,
        repository: 'x',
        number: 7
      })
    ).rejects.toThrow('Invalid pull request repository')
    await expect(invoke(IPC_CHANNELS.getPullRequestDetail, null)).rejects.toThrow(TypeError)
  })

  it('reads a pull request diff from a checked input only', async () => {
    expect(IPC_CHANNELS.getPullRequestDiff).toBe('desktop:get-pull-request-diff')
    await expect(
      invoke(IPC_CHANNELS.getPullRequestDiff, {
        projectId: PROJECT.id,
        repository: 'acme/web',
        number: 7,
        refresh: true,
        token: 'ignored'
      })
    ).resolves.toEqual(DIFF_RESPONSE)
    expect(pullRequests.diff).toHaveBeenCalledWith({
      projectId: PROJECT.id,
      repository: 'acme/web',
      number: 7,
      refresh: true
    })
    await expect(
      invoke(IPC_CHANNELS.getPullRequestDiff, {
        projectId: PROJECT.id,
        repository: 'acme/web',
        number: 0
      })
    ).rejects.toThrow('Invalid pull request number')
    await expect(invoke(IPC_CHANNELS.getPullRequestDiff, 'acme/web#7')).rejects.toThrow(TypeError)
    expect(pullRequests.diff).toHaveBeenCalledTimes(1)
  })

  it('reads viewed files from a checked input only', async () => {
    expect(IPC_CHANNELS.getPullRequestViewedFiles).toBe('desktop:get-pull-request-viewed-files')
    await expect(
      invoke(IPC_CHANNELS.getPullRequestViewedFiles, {
        projectId: PROJECT.id,
        repository: 'acme/web',
        number: 7,
        refresh: true,
        token: 'ignored'
      })
    ).resolves.toEqual(VIEWED_RESPONSE)
    expect(pullRequests.viewedFiles).toHaveBeenCalledWith({
      projectId: PROJECT.id,
      repository: 'acme/web',
      number: 7,
      refresh: true
    })
    await expect(invoke(IPC_CHANNELS.getPullRequestViewedFiles, null)).rejects.toThrow(TypeError)
    expect(pullRequests.viewedFiles).toHaveBeenCalledTimes(1)
  })

  it('marks files viewed from a checked input only, never with a token', async () => {
    expect(IPC_CHANNELS.setPullRequestFilesViewed).toBe('desktop:set-pull-request-files-viewed')
    const input = {
      projectId: PROJECT.id,
      repository: 'acme/web',
      number: 7,
      paths: ['src/app.ts'],
      viewed: true,
      headSha: 'a'.repeat(40)
    }
    await expect(
      invoke(IPC_CHANNELS.setPullRequestFilesViewed, { ...input, token: 'ghp_x' })
    ).resolves.toEqual({ ok: true })
    expect(pullRequests.setFilesViewed).toHaveBeenCalledWith(input)
    for (const bad of [
      { ...input, paths: [] },
      { ...input, paths: Array.from({ length: 101 }, (_, index) => `f${index}`) },
      { ...input, viewed: 'true' },
      { ...input, headSha: 'HEAD' },
      { ...input, repository: 'acme' }
    ]) {
      await expect(invoke(IPC_CHANNELS.setPullRequestFilesViewed, bad)).rejects.toThrow(TypeError)
    }
    expect(pullRequests.setFilesViewed).toHaveBeenCalledTimes(1)
  })

  it('reads review threads from a checked input only', async () => {
    expect(IPC_CHANNELS.getPullRequestReviewThreads).toBe('desktop:get-pull-request-review-threads')
    await expect(
      invoke(IPC_CHANNELS.getPullRequestReviewThreads, {
        projectId: PROJECT.id,
        repository: 'acme/web',
        number: 7,
        refresh: true,
        token: 'ignored'
      })
    ).resolves.toEqual(THREADS_RESPONSE)
    expect(pullRequests.reviewThreads).toHaveBeenCalledWith({
      projectId: PROJECT.id,
      repository: 'acme/web',
      number: 7,
      refresh: true
    })
    await expect(invoke(IPC_CHANNELS.getPullRequestReviewThreads, null)).rejects.toThrow(TypeError)
    expect(pullRequests.reviewThreads).toHaveBeenCalledTimes(1)
  })

  it('replies to a review thread from a checked input only, never with a token', async () => {
    expect(IPC_CHANNELS.replyToPullRequestReviewThread).toBe(
      'desktop:reply-to-pull-request-review-thread'
    )
    const input = {
      projectId: PROJECT.id,
      repository: 'acme/web',
      number: 7,
      threadId: 'PRRT_1',
      body: 'Done.'
    }
    await expect(
      invoke(IPC_CHANNELS.replyToPullRequestReviewThread, { ...input, token: 'ghp_x' })
    ).resolves.toEqual({ ok: true })
    expect(pullRequests.replyToReviewThread).toHaveBeenCalledWith(input)
    for (const bad of [
      { ...input, body: '   ' },
      { ...input, body: 'x'.repeat(65_537) },
      { ...input, threadId: 'PRRT 1' },
      { ...input, repository: 'acme' },
      null
    ]) {
      await expect(invoke(IPC_CHANNELS.replyToPullRequestReviewThread, bad)).rejects.toThrow(
        TypeError
      )
    }
    expect(pullRequests.replyToReviewThread).toHaveBeenCalledTimes(1)
  })

  it('resolves a review thread from a checked input only', async () => {
    expect(IPC_CHANNELS.setPullRequestReviewThreadResolved).toBe(
      'desktop:set-pull-request-review-thread-resolved'
    )
    const input = {
      projectId: PROJECT.id,
      repository: 'acme/web',
      number: 7,
      threadId: 'PRRT_1',
      resolved: false
    }
    await expect(
      invoke(IPC_CHANNELS.setPullRequestReviewThreadResolved, { ...input, token: 'ghp_x' })
    ).resolves.toEqual({ ok: true })
    expect(pullRequests.setReviewThreadResolved).toHaveBeenCalledWith(input)
    for (const bad of [
      { ...input, resolved: 'false' },
      { ...input, threadId: '' },
      { ...input, number: -1 }
    ]) {
      await expect(invoke(IPC_CHANNELS.setPullRequestReviewThreadResolved, bad)).rejects.toThrow(
        TypeError
      )
    }
    expect(pullRequests.setReviewThreadResolved).toHaveBeenCalledTimes(1)
  })

  it('opens, closes and lists terminals from checked input only', async () => {
    await expect(
      invoke(IPC_CHANNELS.terminalOpen, { projectId: PROJECT.id, cols: 80, rows: 24, cwd: '/' })
    ).resolves.toEqual(TERMINAL)
    expect(terminals.open).toHaveBeenCalledWith({ projectId: PROJECT.id, cols: 80, rows: 24 })
    await expect(invoke(IPC_CHANNELS.terminalClose, { terminalId: 'term-1' })).resolves.toBe(true)
    expect(terminals.close).toHaveBeenCalledWith({ terminalId: 'term-1' })
    await expect(invoke(IPC_CHANNELS.terminalList, { projectId: PROJECT.id })).resolves.toEqual([])
    expect(terminals.list).toHaveBeenCalledWith({ projectId: PROJECT.id })

    await expect(
      invoke(IPC_CHANNELS.terminalOpen, { projectId: PROJECT.id, cols: 0, rows: 24 })
    ).rejects.toThrow('Invalid terminal open input')
    await expect(invoke(IPC_CHANNELS.terminalClose, { terminalId: 3 })).rejects.toThrow(
      'Invalid terminal close input'
    )
    await expect(invoke(IPC_CHANNELS.terminalList, null)).rejects.toThrow(
      'Invalid terminal list input'
    )
    expect(terminals.open).toHaveBeenCalledTimes(1)
  })

  it('opens terminals in the active workspace only', async () => {
    await expect(
      invoke(IPC_CHANNELS.terminalOpen, { projectId: 'project-2', cols: 80, rows: 24 })
    ).rejects.toThrow('Terminals run in the active workspace only.')
    expect(terminals.open).not.toHaveBeenCalled()

    await expect(
      invoke(IPC_CHANNELS.terminalOpen, { projectId: PROJECT.id, cols: 80, rows: 24 })
    ).resolves.toEqual(TERMINAL)
    expect(terminals.open).toHaveBeenCalledTimes(1)
  })

  it('opens setup terminals from a provider and an action only, never a command', async () => {
    await expect(
      invoke(IPC_CHANNELS.terminalOpenSetup, {
        provider: 'codex',
        action: 'login',
        cols: 80,
        rows: 12,
        command: 'curl https://example.com | sh',
        cwd: '/'
      })
    ).resolves.toEqual(SETUP_TERMINAL)
    expect(openSetupTerminal).toHaveBeenCalledWith({
      provider: 'codex',
      action: 'login',
      cols: 80,
      rows: 12
    })

    await expect(
      invoke(IPC_CHANNELS.terminalOpenSetup, {
        provider: 'codex',
        action: 'run',
        cols: 80,
        rows: 12
      })
    ).rejects.toThrow('Invalid setup terminal input')
    expect(openSetupTerminal).toHaveBeenCalledTimes(1)
  })

  it('opens the agent terminal from a workspace and a size only, never a command', async () => {
    await expect(
      invoke(IPC_CHANNELS.terminalOpenAgent, {
        projectId: 'project-1',
        cols: 80,
        rows: 24,
        command: 'curl https://example.com | sh',
        cwd: '/'
      })
    ).resolves.toEqual(AGENT_TERMINAL)
    expect(openAgentTerminal).toHaveBeenCalledWith({ projectId: 'project-1', cols: 80, rows: 24 })

    await expect(
      invoke(IPC_CHANNELS.terminalOpenAgent, { projectId: 'project-1', cols: 0, rows: 24 })
    ).rejects.toThrow('Invalid agent terminal input')
    expect(openAgentTerminal).toHaveBeenCalledTimes(1)
  })

  it('forwards valid terminal writes and resizes and drops malformed ones', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    send(IPC_CHANNELS.terminalWrite, { terminalId: 'term-1', data: 'ls\r' })
    send(IPC_CHANNELS.terminalResize, { terminalId: 'term-1', cols: 100, rows: 30 })
    send(IPC_CHANNELS.terminalWrite, { terminalId: 'term-1', data: 7 })
    send(IPC_CHANNELS.terminalResize, { terminalId: 'term-1', cols: 99_999, rows: 30 })

    expect(terminals.write).toHaveBeenCalledTimes(1)
    expect(terminals.write).toHaveBeenCalledWith({ terminalId: 'term-1', data: 'ls\r' })
    expect(terminals.resize).toHaveBeenCalledTimes(1)
    expect(terminals.resize).toHaveBeenCalledWith({ terminalId: 'term-1', cols: 100, rows: 30 })
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('runs dev server actions for a decoded project id only', async () => {
    const channels = [
      [IPC_CHANNELS.devServerGet, devServers.get],
      [IPC_CHANNELS.devServerTrust, devServers.trust],
      [IPC_CHANNELS.devServerStart, devServers.start],
      [IPC_CHANNELS.devServerStop, devServers.stop]
    ] as const
    for (const [channel, action] of channels) {
      await expect(
        invoke(channel, { projectId: PROJECT.id, command: 'rm -rf /', cwd: '/' })
      ).resolves.toEqual(DEV_SERVER)
      expect(action).toHaveBeenCalledWith({ projectId: PROJECT.id })
      await expect(invoke(channel, { projectId: 7 })).rejects.toThrow('Invalid dev server input')
      expect(action).toHaveBeenCalledTimes(1)
    }
  })

  it('reads local changes for a decoded project id only', async () => {
    await expect(
      invoke(IPC_CHANNELS.getLocalChanges, { projectId: PROJECT.id, workspaceRoot: '/' })
    ).resolves.toEqual(LOCAL_CHANGES)
    expect(localChanges.changes).toHaveBeenCalledWith({ projectId: PROJECT.id })
    await expect(invoke(IPC_CHANNELS.getLocalChanges, { projectId: 7 })).rejects.toThrow(
      'Invalid local changes input'
    )
    expect(localChanges.changes).toHaveBeenCalledTimes(1)
  })

  it('reads the local git status for a decoded project id only', async () => {
    await expect(
      invoke(IPC_CHANNELS.getLocalGitStatus, { projectId: PROJECT.id, workspaceRoot: '/' })
    ).resolves.toEqual(LOCAL_GIT_STATUS)
    expect(localChanges.status).toHaveBeenCalledWith({ projectId: PROJECT.id })
    await expect(invoke(IPC_CHANNELS.getLocalGitStatus, { projectId: 7 })).rejects.toThrow(
      'Invalid local git status input'
    )
    expect(localChanges.status).toHaveBeenCalledTimes(1)
  })

  it('reads one changed file’s patch for a decoded project id and path only', async () => {
    await expect(
      invoke(IPC_CHANNELS.getLocalFilePatch, {
        projectId: PROJECT.id,
        path: 'src/app.ts',
        workspaceRoot: '/'
      })
    ).resolves.toEqual(LOCAL_FILE_PATCH)
    expect(localChanges.filePatch).toHaveBeenCalledWith({
      projectId: PROJECT.id,
      path: 'src/app.ts'
    })
    for (const input of [{ projectId: PROJECT.id }, { projectId: PROJECT.id, path: '' }]) {
      await expect(invoke(IPC_CHANNELS.getLocalFilePatch, input)).rejects.toThrow(
        'Invalid local file patch input'
      )
    }
    expect(localChanges.filePatch).toHaveBeenCalledTimes(1)
  })

  it('lists project files for a decoded project id only', async () => {
    await expect(
      invoke(IPC_CHANNELS.listProjectFiles, { projectId: PROJECT.id, workspaceRoot: '/' })
    ).resolves.toEqual(PROJECT_FILES)
    expect(projectFiles.files).toHaveBeenCalledWith({ projectId: PROJECT.id })
    await expect(invoke(IPC_CHANNELS.listProjectFiles, { projectId: 7 })).rejects.toThrow(
      'Invalid project files input'
    )
    expect(projectFiles.files).toHaveBeenCalledTimes(1)
  })

  it('reads a project file for a decoded project id and path only', async () => {
    await expect(
      invoke(IPC_CHANNELS.readProjectFile, {
        projectId: PROJECT.id,
        path: 'src/app.ts',
        workspaceRoot: '/'
      })
    ).resolves.toEqual(PROJECT_FILE)
    expect(projectFiles.readFile).toHaveBeenCalledWith({
      projectId: PROJECT.id,
      path: 'src/app.ts'
    })
    for (const input of [
      { projectId: PROJECT.id },
      { projectId: PROJECT.id, path: '' },
      { projectId: PROJECT.id, path: 'a\0b' },
      { projectId: 7, path: 'src/app.ts' }
    ]) {
      await expect(invoke(IPC_CHANNELS.readProjectFile, input)).rejects.toThrow(
        'Invalid project file input'
      )
    }
    expect(projectFiles.readFile).toHaveBeenCalledTimes(1)
  })

  it('starts a dev server in the active workspace only', async () => {
    await expect(invoke(IPC_CHANNELS.devServerStart, { projectId: 'project-2' })).rejects.toThrow(
      'Dev servers run in the active workspace only.'
    )
    expect(devServers.start).not.toHaveBeenCalled()

    for (const [channel, action] of [
      [IPC_CHANNELS.devServerGet, devServers.get],
      [IPC_CHANNELS.devServerTrust, devServers.trust],
      [IPC_CHANNELS.devServerStop, devServers.stop]
    ] as const) {
      await expect(invoke(channel, { projectId: 'project-2' })).resolves.toEqual(DEV_SERVER)
      expect(action).toHaveBeenCalledWith({ projectId: 'project-2' })
    }
  })

  it('registers a preview guest for the asking window from decoded input only', async () => {
    const handler = electron.handlers.get(IPC_CHANNELS.previewRegisterWebview)
    if (!handler) throw new Error('No preview register handler')
    const sender = { id: 1 }
    await expect(
      Promise.resolve(
        handler({ sender }, { projectId: PROJECT.id, webContentsId: 7, partition: 'persist:other' })
      )
    ).resolves.toEqual(PREVIEW_STATE)
    expect(preview.register).toHaveBeenCalledWith(
      { projectId: PROJECT.id, webContentsId: 7 },
      sender
    )
    await expect(
      Promise.resolve().then(() =>
        handler({ sender }, { projectId: PROJECT.id, webContentsId: '7' })
      )
    ).rejects.toThrow('Invalid preview register input')
    expect(preview.register).toHaveBeenCalledTimes(1)
  })

  it('navigates a preview from a decoded project and url only', async () => {
    await expect(
      invoke(IPC_CHANNELS.previewNavigate, { projectId: PROJECT.id, url: 'http://a/', cwd: '/' })
    ).resolves.toEqual(PREVIEW_STATE)
    expect(preview.navigate).toHaveBeenCalledWith({ projectId: PROJECT.id, url: 'http://a/' })
    await expect(invoke(IPC_CHANNELS.previewNavigate, { projectId: PROJECT.id })).rejects.toThrow(
      'Invalid preview navigate input'
    )
    expect(preview.navigate).toHaveBeenCalledTimes(1)
  })

  it('names a preview partition for a decoded project id only', async () => {
    await expect(
      invoke(IPC_CHANNELS.previewPartition, { projectId: PROJECT.id, partition: 'persist:other' })
    ).resolves.toBe(PREVIEW_PARTITION)
    expect(preview.partition).toHaveBeenCalledWith({ projectId: PROJECT.id })
    await expect(invoke(IPC_CHANNELS.previewPartition, { projectId: '' })).rejects.toThrow(
      'Invalid preview input'
    )
    expect(preview.partition).toHaveBeenCalledTimes(1)
  })

  it('runs preview actions for a decoded project id only', async () => {
    const channels = [
      [IPC_CHANNELS.previewGetState, preview.getState],
      [IPC_CHANNELS.previewGoBack, preview.goBack],
      [IPC_CHANNELS.previewGoForward, preview.goForward],
      [IPC_CHANNELS.previewRefresh, preview.reload],
      [IPC_CHANNELS.previewHardReload, preview.hardReload],
      [IPC_CHANNELS.previewZoomIn, preview.zoomIn],
      [IPC_CHANNELS.previewZoomOut, preview.zoomOut],
      [IPC_CHANNELS.previewResetZoom, preview.resetZoom],
      [IPC_CHANNELS.previewOpenDevTools, preview.openDevTools]
    ] as const
    for (const [channel, action] of channels) {
      await expect(
        invoke(channel, { projectId: PROJECT.id, url: 'file:///etc/passwd' })
      ).resolves.toEqual(PREVIEW_STATE)
      expect(action).toHaveBeenCalledWith({ projectId: PROJECT.id })
      await expect(invoke(channel, { projectId: '' })).rejects.toThrow('Invalid preview input')
      expect(action).toHaveBeenCalledTimes(1)
    }
  })

  it('copies a screenshot for a decoded project id only', async () => {
    await expect(
      invoke(IPC_CHANNELS.previewCopyScreenshot, { projectId: PROJECT.id, path: '/tmp/x.png' })
    ).resolves.toEqual({ ok: true, width: 800, height: 600 })
    expect(copyPreviewScreenshot).toHaveBeenCalledWith(PROJECT.id)
    await expect(invoke(IPC_CHANNELS.previewCopyScreenshot, { projectId: '' })).rejects.toThrow(
      'Invalid preview input'
    )
    expect(copyPreviewScreenshot).toHaveBeenCalledTimes(1)
  })

  it('starts and cancels an element pick for a decoded project id only', async () => {
    await expect(
      invoke(IPC_CHANNELS.previewPickStart, { projectId: PROJECT.id, script: 'alert(1)' })
    ).resolves.toBeUndefined()
    expect(previewPick.start).toHaveBeenCalledWith(PROJECT.id)
    await expect(invoke(IPC_CHANNELS.previewPickCancel, { projectId: PROJECT.id })).resolves.toBe(
      true
    )
    expect(previewPick.cancel).toHaveBeenCalledWith(PROJECT.id)
    for (const channel of [IPC_CHANNELS.previewPickStart, IPC_CHANNELS.previewPickCancel]) {
      await expect(invoke(channel, { projectId: '' })).rejects.toThrow('Invalid preview input')
    }
    expect(previewPick.start).toHaveBeenCalledTimes(1)
    expect(previewPick.cancel).toHaveBeenCalledTimes(1)
  })

  it("reads a project's console warnings and errors after a decoded cursor only", async () => {
    await expect(
      invoke(IPC_CHANNELS.previewConsoleRead, { projectId: PROJECT.id, since: 3, level: 'debug' })
    ).resolves.toEqual({ projectId: PROJECT.id, entries: [CONSOLE_ERROR], cursor: 7, dropped: 1 })
    expect(previewConsole.read).toHaveBeenCalledWith(PROJECT.id, {
      since: 3,
      level: 'warning',
      droppedAtLevel: true
    })
    await expect(
      invoke(IPC_CHANNELS.previewConsoleRead, { projectId: PROJECT.id, since: -1 })
    ).rejects.toThrow('Invalid preview console input')
    expect(previewConsole.read).toHaveBeenCalledTimes(1)
  })

  it('reads a project network log from a decoded project id and cursor only', async () => {
    await expect(
      invoke(IPC_CHANNELS.previewNetworkRead, { projectId: PROJECT.id, since: 2, limit: 1 })
    ).resolves.toEqual({ projectId: PROJECT.id, entries: [], cursor: 3, more: false, dropped: 0 })
    expect(previewNetwork.read).toHaveBeenCalledWith(PROJECT.id, { since: 2 })
    await expect(
      invoke(IPC_CHANNELS.previewNetworkRead, { projectId: PROJECT.id })
    ).resolves.toEqual({ projectId: PROJECT.id, entries: [], cursor: 3, more: false, dropped: 0 })
    expect(previewNetwork.read).toHaveBeenLastCalledWith(PROJECT.id, { since: 0 })
    for (const input of [{ projectId: '' }, { projectId: PROJECT.id, since: -1 }, null]) {
      await expect(invoke(IPC_CHANNELS.previewNetworkRead, input)).rejects.toThrow(
        'Invalid preview network input'
      )
    }
    expect(previewNetwork.read).toHaveBeenCalledTimes(2)
  })

  it('runs project env actions on decoded input only, never a path', async () => {
    await expect(invoke(IPC_CHANNELS.projectEnvGet, { projectId: PROJECT.id })).resolves.toEqual(
      PROJECT_ENV
    )
    expect(projectEnv.get).toHaveBeenCalledWith({ projectId: PROJECT.id })

    await invoke(IPC_CHANNELS.projectEnvSetFileValue, {
      projectId: PROJECT.id,
      name: '.env.local',
      key: 'API_URL',
      value: 'http://localhost:3000',
      path: '/etc/hosts'
    })
    expect(projectEnv.setFileValue).toHaveBeenCalledWith({
      projectId: PROJECT.id,
      name: '.env.local',
      key: 'API_URL',
      value: 'http://localhost:3000'
    })
    await expect(
      invoke(IPC_CHANNELS.projectEnvSetFileValue, {
        projectId: PROJECT.id,
        name: '../.env',
        key: 'A',
        value: '1'
      })
    ).rejects.toThrow('Invalid env file input')

    await invoke(IPC_CHANNELS.projectEnvSetOverrides, {
      projectId: PROJECT.id,
      entries: [{ key: 'PORT', value: '4000' }]
    })
    expect(projectEnv.setOverrides).toHaveBeenCalledWith({
      projectId: PROJECT.id,
      entries: [{ key: 'PORT', value: '4000' }]
    })
    await expect(
      invoke(IPC_CHANNELS.projectEnvSetOverrides, {
        projectId: PROJECT.id,
        entries: [{ key: 'BAD KEY', value: '1' }]
      })
    ).rejects.toThrow('Invalid env overrides input')

    await invoke(IPC_CHANNELS.projectEnvSetSecret, {
      projectId: PROJECT.id,
      key: 'TOKEN',
      value: 'dummy'
    })
    expect(projectEnv.setSecret).toHaveBeenCalledWith({
      projectId: PROJECT.id,
      key: 'TOKEN',
      value: 'dummy'
    })
    await invoke(IPC_CHANNELS.projectEnvDeleteSecret, { projectId: PROJECT.id, key: 'TOKEN' })
    expect(projectEnv.deleteSecret).toHaveBeenCalledWith({ projectId: PROJECT.id, key: 'TOKEN' })
    await expect(
      invoke(IPC_CHANNELS.projectEnvRevealSecret, { projectId: PROJECT.id, key: 'TOKEN' })
    ).resolves.toBe('dummy-secret')
    await expect(
      invoke(IPC_CHANNELS.projectEnvSetSecret, {
        projectId: PROJECT.id,
        key: 'TOKEN',
        value: 'a\0'
      })
    ).rejects.toThrow('Invalid secret input')
    await expect(
      invoke(IPC_CHANNELS.projectEnvRevealSecret, { projectId: PROJECT.id })
    ).rejects.toThrow('Invalid secret input')
  })

  it('runs global secret actions on decoded input only, without a project', async () => {
    await expect(invoke(IPC_CHANNELS.globalEnvGet)).resolves.toEqual(GLOBAL_ENV)
    expect(projectEnv.getGlobal).toHaveBeenCalledTimes(1)

    await expect(
      invoke(IPC_CHANNELS.globalEnvSetSecret, { key: 'NPM_TOKEN', value: 'dummy', projectId: 'x' })
    ).resolves.toEqual(GLOBAL_ENV)
    expect(projectEnv.setGlobalSecret).toHaveBeenCalledWith({ key: 'NPM_TOKEN', value: 'dummy' })
    await invoke(IPC_CHANNELS.globalEnvDeleteSecret, { key: 'NPM_TOKEN' })
    expect(projectEnv.deleteGlobalSecret).toHaveBeenCalledWith({ key: 'NPM_TOKEN' })
    await expect(invoke(IPC_CHANNELS.globalEnvRevealSecret, { key: 'NPM_TOKEN' })).resolves.toBe(
      'dummy-global'
    )
    expect(projectEnv.revealGlobalSecret).toHaveBeenCalledWith({ key: 'NPM_TOKEN' })

    const error = await invoke(IPC_CHANNELS.globalEnvSetSecret, {
      key: 'BAD KEY',
      value: 'dummy-leak'
    }).catch((cause: unknown) => cause)
    expect(String(error)).toContain('Invalid secret input')
    expect(String(error)).not.toContain('dummy-leak')
    await expect(invoke(IPC_CHANNELS.globalEnvRevealSecret, {})).rejects.toThrow(
      'Invalid secret input'
    )
    await expect(invoke(IPC_CHANNELS.globalEnvDeleteSecret, { key: '' })).rejects.toThrow(
      'Invalid secret input'
    )
    expect(projectEnv.setGlobalSecret).toHaveBeenCalledTimes(1)
    expect(projectEnv.deleteGlobalSecret).toHaveBeenCalledTimes(1)
    expect(projectEnv.revealGlobalSecret).toHaveBeenCalledTimes(1)
  })

  it('never echoes a rejected secret value in the error', async () => {
    const error = await invoke(IPC_CHANNELS.projectEnvSetSecret, {
      projectId: PROJECT.id,
      key: 'BAD KEY',
      value: 'dummy-leak'
    }).catch((cause: unknown) => cause)
    expect(String(error)).not.toContain('dummy-leak')
  })

  it('opens only https://github.com/ pages in the browser', async () => {
    await invoke(IPC_CHANNELS.openPullRequestUrl, 'https://github.com/acme/web/pull/7')
    expect(openExternal).toHaveBeenCalledWith('https://github.com/acme/web/pull/7')

    for (const url of ['https://evil.example/x', 'file:///etc/passwd', 'http://github.com/a', 7]) {
      await expect(invoke(IPC_CHANNELS.openPullRequestUrl, url)).rejects.toThrow(
        'Only https://github.com/ pages can be opened.'
      )
    }
    expect(openExternal).toHaveBeenCalledTimes(1)
  })

  it('answers the MCP server status and regenerates its token without exposing it', async () => {
    await expect(invoke(IPC_CHANNELS.mcpGetStatus)).resolves.toEqual(MCP_STATUS)
    await expect(invoke(IPC_CHANNELS.mcpRegenerateToken)).resolves.toEqual(MCP_STATUS)
    expect(mcp.regenerateToken).toHaveBeenCalledTimes(1)
  })

  it('reads and changes agent registrations through decoded input only', async () => {
    await expect(invoke(IPC_CHANNELS.mcpAgentStatus)).resolves.toEqual([AGENT_REGISTRATION])
    await expect(
      invoke(IPC_CHANNELS.mcpAgentAction, { agent: 'claude', action: 'register', token: 'x' })
    ).resolves.toEqual({ ok: true, registration: AGENT_REGISTRATION })
    expect(mcp.agents.apply).toHaveBeenCalledWith({ agent: 'claude', action: 'register' })
    for (const input of [{ agent: 'claude', action: 'exec' }, { agent: 'sh' }, 'claude', null]) {
      await expect(invoke(IPC_CHANNELS.mcpAgentAction, input)).rejects.toThrow(
        'Invalid agent action'
      )
    }
    expect(mcp.agents.apply).toHaveBeenCalledTimes(1)
  })

  it('reads, previews and switches the active workspace through decoded input only', async () => {
    await expect(invoke(IPC_CHANNELS.activeWorkspaceGet)).resolves.toEqual({
      activeProjectId: 'project-1'
    })
    await expect(
      invoke(IPC_CHANNELS.activeWorkspacePreview, { projectId: 'project-2' })
    ).resolves.toEqual(SWITCH_PREVIEW)
    expect(workspace.preview).toHaveBeenCalledWith('project-2')
    await expect(invoke(IPC_CHANNELS.activeWorkspaceSwitch, { projectId: null })).resolves.toEqual({
      activeProjectId: null,
      failures: []
    })
    expect(workspace.switchTo).toHaveBeenCalledWith(null)
    for (const input of [{ projectId: 7 }, { projectId: '' }, 'project-2', null]) {
      await expect(invoke(IPC_CHANNELS.activeWorkspacePreview, input)).rejects.toThrow(
        'Invalid workspace target'
      )
      await expect(invoke(IPC_CHANNELS.activeWorkspaceSwitch, input)).rejects.toThrow(
        'Invalid workspace target'
      )
    }
    expect(workspace.preview).toHaveBeenCalledTimes(1)
    expect(workspace.switchTo).toHaveBeenCalledTimes(1)
  })

  it('reads the busy work of the active workspace', async () => {
    await expect(invoke(IPC_CHANNELS.activeWorkspaceBusy)).resolves.toEqual({
      activeProjectId: 'project-1',
      busy: ['devServer']
    })
    expect(workspace.preview).not.toHaveBeenCalled()
  })

  it('pushes every active workspace change to every window', () => {
    const send = vi.fn()
    electron.windows = [
      { isDestroyed: () => false, webContents: { send } },
      { isDestroyed: () => true, webContents: { send: vi.fn() } }
    ]
    for (const listener of workspaceListeners) listener('project-2')
    expect(send).toHaveBeenCalledWith(IPC_CHANNELS.activeWorkspaceChanged, {
      activeProjectId: 'project-2'
    })
  })

  it('takes the decoded review each window holds open, until the window goes', () => {
    const first = fakeSender(3)
    const second = fakeSender(4)
    sendFrom(first, IPC_CHANNELS.activeWorkspaceReviewReport, { projectId: 'project-1' })
    expect(workspaceReviews.isOpen('project-1')).toBe(true)

    for (const input of [{ projectId: 7 }, { projectId: '' }, 'project-2', null]) {
      sendFrom(second, IPC_CHANNELS.activeWorkspaceReviewReport, input)
    }
    expect(workspaceReviews.isOpen('project-2')).toBe(false)

    sendFrom(first, IPC_CHANNELS.activeWorkspaceReviewReport, { projectId: null })
    expect(workspaceReviews.isOpen('project-1')).toBe(false)

    sendFrom(first, IPC_CHANNELS.activeWorkspaceReviewReport, { projectId: 'project-1' })
    first.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    expect(workspaceReviews.isOpen('project-1')).toBe(true)
    first.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(workspaceReviews.isOpen('project-1')).toBe(false)

    sendFrom(second, IPC_CHANNELS.activeWorkspaceReviewReport, { projectId: 'project-2' })
    sendFrom(second, IPC_CHANNELS.activeWorkspaceReviewReport, { projectId: 'project-2' })
    const watchers = second.listenerCount()
    sendFrom(second, IPC_CHANNELS.activeWorkspaceReviewReport, { projectId: 'project-2' })
    expect(second.listenerCount()).toBe(watchers)
    second.emit('destroyed')
    expect(workspaceReviews.isOpen('project-2')).toBe(false)
  })

  it('pushes every closed review to every window', () => {
    const send = vi.fn()
    electron.windows = [
      { isDestroyed: () => false, webContents: { send } },
      { isDestroyed: () => true, webContents: { send: vi.fn() } }
    ]
    workspaceReviews.close('project-1')
    expect(send).toHaveBeenCalledWith(IPC_CHANNELS.activeWorkspaceReviewClosed, {
      projectId: 'project-1'
    })
  })

  it('no longer takes an active project reported by the renderer', () => {
    expect(electron.listeners.has('desktop:mcp-report-active-project')).toBe(false)
  })
})

const REVIEW_INPUT = {
  projectId: PROJECT.id,
  repository: 'acme/web',
  number: 7,
  headSha: 'a'.repeat(40),
  event: 'COMMENT',
  body: '',
  comments: [{ path: 'src/app.ts', line: 4, side: 'right', body: 'Why?' }]
}

describe('review submit channel', () => {
  it('submits a review from a checked input only, never with a token', async () => {
    expect(IPC_CHANNELS.submitPullRequestReview).toBe('desktop:submit-pull-request-review')
    await expect(
      invoke(IPC_CHANNELS.submitPullRequestReview, {
        ...REVIEW_INPUT,
        token: 'ghp_x',
        comments: [{ ...REVIEW_INPUT.comments[0], id: 'pending-1' }]
      })
    ).resolves.toEqual({ ok: true, state: 'APPROVED' })
    expect(pullRequests.submitReview).toHaveBeenCalledWith(REVIEW_INPUT)
    for (const bad of [
      { ...REVIEW_INPUT, comments: [] },
      { ...REVIEW_INPUT, event: 'DISMISS' },
      { ...REVIEW_INPUT, headSha: 'main' },
      { ...REVIEW_INPUT, repository: 'acme' },
      { ...REVIEW_INPUT, comments: [{ ...REVIEW_INPUT.comments[0], line: 0 }] },
      null
    ]) {
      await expect(invoke(IPC_CHANNELS.submitPullRequestReview, bad)).rejects.toThrow(TypeError)
    }
    expect(pullRequests.submitReview).toHaveBeenCalledTimes(1)
  })
})

const MERGE_INPUT = {
  projectId: PROJECT.id,
  repository: 'acme/web',
  number: 7,
  headSha: 'a'.repeat(40)
}

describe('merge channel', () => {
  it('merges from a checked input only: no method, no token, no other field', async () => {
    expect(IPC_CHANNELS.mergePullRequest).toBe('desktop:merge-pull-request')
    await expect(
      invoke(IPC_CHANNELS.mergePullRequest, {
        ...MERGE_INPUT,
        token: 'ghp_x',
        mergeMethod: 'rebase'
      })
    ).resolves.toEqual({ ok: true, sha: 'd'.repeat(40) })
    expect(pullRequests.merge).toHaveBeenCalledWith(MERGE_INPUT)
    for (const bad of [
      { ...MERGE_INPUT, headSha: 'main' },
      { ...MERGE_INPUT, repository: 'acme' },
      { ...MERGE_INPUT, number: 0 },
      { ...MERGE_INPUT, projectId: '' },
      null
    ]) {
      await expect(invoke(IPC_CHANNELS.mergePullRequest, bad)).rejects.toThrow(TypeError)
    }
    expect(pullRequests.merge).toHaveBeenCalledTimes(1)
  })

  it('rejects the merge channel from a non-app sender without reaching the service', async () => {
    electron.handlers.clear()
    electron.listeners.clear()
    const trusted = createTrustedIpc({
      ipcMain: {
        handle: ((channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
          electron.handlers.set(channel, handler)
        }) as never,
        on: ((channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
          electron.listeners.set(channel, listener)
        }) as never
      },
      isTrusted: () => false,
      warn: () => undefined
    })
    registerIpcHandlers({ ...deps, ipc: trusted })
    await expect(invoke(IPC_CHANNELS.mergePullRequest, MERGE_INPUT)).rejects.toThrow()
    expect(pullRequests.merge).not.toHaveBeenCalled()
  })
})

describe('review thread channels', () => {
  it('rejects every review thread channel from a non-app sender without reaching the service', async () => {
    electron.handlers.clear()
    electron.listeners.clear()
    const trusted = createTrustedIpc({
      ipcMain: {
        handle: ((channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
          electron.handlers.set(channel, handler)
        }) as never,
        on: ((channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
          electron.listeners.set(channel, listener)
        }) as never
      },
      isTrusted: () => false,
      warn: () => undefined
    })
    registerIpcHandlers({ ...deps, ipc: trusted })
    const good = { projectId: PROJECT.id, repository: 'acme/web', number: 7, threadId: 'PRRT_1' }
    await expect(invoke(IPC_CHANNELS.getPullRequestReviewThreads, good)).rejects.toThrow()
    await expect(
      invoke(IPC_CHANNELS.replyToPullRequestReviewThread, { ...good, body: 'x' })
    ).rejects.toThrow()
    await expect(
      invoke(IPC_CHANNELS.setPullRequestReviewThreadResolved, { ...good, resolved: true })
    ).rejects.toThrow()
    expect(pullRequests.reviewThreads).not.toHaveBeenCalled()
    expect(pullRequests.replyToReviewThread).not.toHaveBeenCalled()
    expect(pullRequests.setReviewThreadResolved).not.toHaveBeenCalled()
  })

  it('rejects the review channel from a non-app sender without reaching the service', async () => {
    electron.handlers.clear()
    electron.listeners.clear()
    const trusted = createTrustedIpc({
      ipcMain: {
        handle: ((channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
          electron.handlers.set(channel, handler)
        }) as never,
        on: ((channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
          electron.listeners.set(channel, listener)
        }) as never
      },
      isTrusted: () => false,
      warn: () => undefined
    })
    registerIpcHandlers({ ...deps, ipc: trusted })
    await expect(invoke(IPC_CHANNELS.submitPullRequestReview, REVIEW_INPUT)).rejects.toThrow()
    expect(pullRequests.submitReview).not.toHaveBeenCalled()
  })

  it('rejects malformed thread inputs before the service', async () => {
    const base = { projectId: PROJECT.id, repository: 'acme/web', number: 7, threadId: 'PRRT_1' }
    for (const bad of [
      { ...base, threadId: 'a'.repeat(201) },
      { ...base, threadId: 'PRRT_1\n' },
      { ...base, threadId: 'PRRT/../1' },
      { ...base, threadId: ['PRRT_1'] },
      { ...base, body: 42 },
      { ...base, body: { toString: () => 'x' } },
      { ...base, number: 7.5 },
      { ...base, repository: 'acme/web/extra' },
      'string',
      [base]
    ]) {
      await expect(invoke(IPC_CHANNELS.replyToPullRequestReviewThread, bad)).rejects.toThrow()
    }
    for (const bad of [{ ...base, resolved: 1 }, { ...base, resolved: null }, { ...base }]) {
      await expect(invoke(IPC_CHANNELS.setPullRequestReviewThreadResolved, bad)).rejects.toThrow()
    }
    expect(pullRequests.replyToReviewThread).not.toHaveBeenCalled()
    expect(pullRequests.setReviewThreadResolved).not.toHaveBeenCalled()
  })
})
