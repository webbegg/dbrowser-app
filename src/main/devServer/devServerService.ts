/**
 * The projects' dev servers: at most one per project, each driven by its own
 * runner and kept running when the user switches projects. Every action
 * names a project; the folder, the commands and the environment are
 * resolved here, never taken from the renderer.
 *
 * Commands run in the project's command session of the terminal service
 * (`dev-<hash>`), one after the other (install, then dev), so their output
 * gets the terminal history, batching and replay and the drawer shows it
 * through the usual terminal channel. A project's commands run only after
 * the user trusted its folder; the install runs when `node_modules` is
 * missing. State changes are pushed as `DevServerEvent`s.
 */
import { createHash } from 'node:crypto'

import { RESERVED_TERMINAL_ID_PREFIX } from '@shared/contracts/terminal'
import type {
  DevServerEvent,
  DevServerProjectInput,
  DevServerSnapshot,
  DevServerState
} from '@shared/contracts/devServer'
import type { RunCommandInput, TerminalService } from '../terminal/terminalService'
import { formatCommand } from './detect'
import type { InspectProjectResult } from './project'
import { createRunner, RunnerBusyError, type DevProcess, type Runner } from './runner'
import type { TrustStore } from './trustStore'

export interface DevServerServiceOptions {
  readonly terminals: Pick<TerminalService, 'prepareCommandSession'> & {
    /** `TerminalService.runCommand`; its pty handle is the runner's process. */
    runCommand(input: RunCommandInput): Promise<DevProcess>
  }
  /** The project's folder, or `null` for an unknown project. */
  readonly resolveProject: (projectId: string) => Promise<{ readonly workspaceRoot: string } | null>
  /** Reads how a folder runs (`inspectProject`). */
  readonly inspect: (dir: string) => Promise<InspectProjectResult>
  readonly trustStore: TrustStore
  /** The readiness probe (`httpProbe`). */
  readonly probe: (url: string) => Promise<boolean>
  /** Receives every state change (main broadcasts them to the windows). */
  readonly emit: (event: DevServerEvent) => void
}

export interface DevServerService {
  /** The project's plan, trust and dev server state. */
  get(input: DevServerProjectInput): Promise<DevServerSnapshot>
  /** Records that the user allowed running the project's commands. */
  trust(input: DevServerProjectInput): Promise<DevServerSnapshot>
  /**
   * Installs when needed, then starts the dev script. Rejects for a project
   * that cannot run or is not trusted; a running dev server is left as is.
   */
  start(input: DevServerProjectInput): Promise<DevServerSnapshot>
  /** Stops the process tree; resolves once it exited or was killed. */
  stop(input: DevServerProjectInput): Promise<DevServerSnapshot>
  /** Whether the project's install or dev script runs now (a switch asks before stopping it). */
  isRunning(projectId: string): boolean
  /**
   * Stops a removed project's dev server and forgets it. Like `stopAll`, it
   * resolves only after the group SIGKILL was sent.
   */
  removeProject(projectId: string): Promise<void>
  /**
   * Stops every dev server (app quit), and waits for removed projects' dev
   * servers still stopping, and refuses new starts. Resolves only
   * after every process group got its SIGKILL, so the pty host disposed right
   * after has delivered it and no descendant outlives the app.
   */
  stopAll(): Promise<void>
}

const IDLE: DevServerState = { status: 'idle' }

/** The reserved terminal id of a project's dev server output (ids allow 64 characters). */
export function devServerTerminalId(projectId: string): string {
  const hash = createHash('sha256').update(projectId).digest('hex').slice(0, 16)
  return `${RESERVED_TERMINAL_ID_PREFIX}${hash}`
}

interface DevServerEntry {
  readonly terminalId: string
  readonly runner: Runner
}

export function createDevServerService(options: DevServerServiceOptions): DevServerService {
  const { terminals, trustStore, emit } = options
  const entries = new Map<string, DevServerEntry>()
  /** Removed projects' dev servers still stopping: quitting waits for them too. */
  const disposals = new Set<Promise<void>>()
  let disposed = false

  function entryFor(projectId: string): DevServerEntry {
    const existing = entries.get(projectId)
    if (existing) return existing
    const terminalId = devServerTerminalId(projectId)
    const runner = createRunner({
      spawn: (command) => terminals.runCommand({ terminalId, command }),
      probe: options.probe
    })
    runner.subscribe((state) => emit({ type: 'state', projectId, state }))
    const entry = { terminalId, runner }
    entries.set(projectId, entry)
    return entry
  }

  async function inspect(projectId: string): Promise<InspectProjectResult> {
    const project = await options.resolveProject(projectId)
    if (!project) throw new Error('Project not found')
    return options.inspect(project.workspaceRoot)
  }

  async function snapshot(
    projectId: string,
    inspected: InspectProjectResult
  ): Promise<DevServerSnapshot> {
    const state = entries.get(projectId)?.runner.getState() ?? IDLE
    const base = { projectId, terminalId: devServerTerminalId(projectId), state }
    if (!inspected.ok) {
      return {
        ...base,
        plan: null,
        problem: { code: inspected.code, message: inspected.message },
        trusted: false
      }
    }
    const { project } = inspected
    return {
      ...base,
      plan: {
        packageManager: project.packageManager,
        script: project.script,
        installCommand: formatCommand(project.install),
        devCommand: formatCommand(project.dev),
        needsInstall: project.needsInstall
      },
      problem: null,
      trusted: await trustStore.isTrusted(project.dir)
    }
  }

  return {
    async get({ projectId }) {
      return snapshot(projectId, await inspect(projectId))
    },

    async trust({ projectId }) {
      const inspected = await inspect(projectId)
      if (!inspected.ok) throw new Error(inspected.message)
      await trustStore.trust(inspected.project.dir)
      return snapshot(projectId, inspected)
    },

    async start({ projectId }) {
      if (disposed) throw new Error('The app is shutting down.')
      const inspected = await inspect(projectId)
      if (!inspected.ok) throw new Error(inspected.message)
      const { project } = inspected
      if (!(await trustStore.isTrusted(project.dir))) {
        throw new Error('Trust this project before running its dev server.')
      }
      // Checked again: the app may have started quitting during the reads above.
      if (disposed) throw new Error('The app is shutting down.')
      const entry = entryFor(projectId)
      if (!entry.runner.isActive()) {
        terminals.prepareCommandSession({ projectId, terminalId: entry.terminalId })
        try {
          entry.runner.start({
            install: project.needsInstall ? formatCommand(project.install) : null,
            dev: formatCommand(project.dev)
          })
        } catch (error) {
          // A concurrent start won the race: one dev server per project.
          if (!(error instanceof RunnerBusyError)) throw error
        }
      }
      return snapshot(projectId, inspected)
    },

    async stop({ projectId }) {
      await entries.get(projectId)?.runner.stop()
      return snapshot(projectId, await inspect(projectId))
    },

    isRunning(projectId) {
      return entries.get(projectId)?.runner.isActive() === true
    },

    async removeProject(projectId) {
      const entry = entries.get(projectId)
      if (!entry) return
      entries.delete(projectId)
      const disposal = entry.runner.dispose()
      disposals.add(disposal)
      try {
        await disposal
      } finally {
        disposals.delete(disposal)
      }
    },

    async stopAll() {
      disposed = true
      await Promise.all([
        ...[...entries.values()].map((entry) => entry.runner.dispose()),
        ...disposals
      ])
    }
  }
}
