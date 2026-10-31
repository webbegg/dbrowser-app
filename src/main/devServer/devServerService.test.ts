import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DevServerEvent } from '@shared/contracts/devServer'
import { isReservedTerminalId } from '@shared/contracts/terminal'
import type { RunCommandInput } from '../terminal/terminalService'
import { createDevServerService, devServerTerminalId } from './devServerService'
import type { InspectProjectResult } from './project'
import type { DevProcess, DevProcessExit } from './runner'
import type { TrustStore } from './trustStore'

class FakeProcess implements DevProcess {
  readonly kills: string[] = []
  private dataListeners = new Set<(data: string) => void>()
  private exitListeners = new Set<(exit: DevProcessExit) => void>()
  private exit: DevProcessExit | null = null

  constructor(
    readonly pid: number,
    readonly command: string
  ) {}

  onData(listener: (data: string) => void): () => void {
    this.dataListeners.add(listener)
    return () => this.dataListeners.delete(listener)
  }

  onExit(listener: (exit: DevProcessExit) => void): () => void {
    if (this.exit) {
      listener(this.exit)
      return () => {}
    }
    this.exitListeners.add(listener)
    return () => this.exitListeners.delete(listener)
  }

  killGroup(signal: 'SIGTERM' | 'SIGKILL'): void {
    this.kills.push(signal)
    if (signal === 'SIGTERM') this.end(null, 15)
  }

  out(text: string): void {
    for (const listener of this.dataListeners) listener(text)
  }

  end(exitCode: number | null, signal: number | null = null): void {
    if (this.exit) return
    this.exit = { exitCode, signal }
    for (const listener of this.exitListeners) listener(this.exit)
  }
}

function inspected(dir: string, needsInstall: boolean): InspectProjectResult {
  return {
    ok: true,
    project: {
      dir,
      repoRoot: dir,
      name: 'web',
      packageManager: 'pnpm',
      script: 'dev',
      install: { command: 'pnpm', args: ['install'] },
      dev: { command: 'pnpm', args: ['run', 'dev'] },
      needsInstall
    }
  }
}

let processes: FakeProcess[]
let runs: RunCommandInput[]
let prepared: Array<{ projectId: string; terminalId: string }>
let events: DevServerEvent[]
let trusted: Set<string>
let inspectResult: (dir: string) => InspectProjectResult

const trustStore: TrustStore = {
  isTrusted: async (dir) => trusted.has(dir),
  trust: async (dir) => {
    trusted.add(dir)
  }
}

function setup(): ReturnType<typeof createDevServerService> {
  return createDevServerService({
    terminals: {
      prepareCommandSession: (input) => {
        prepared.push(input)
      },
      runCommand: async (input) => {
        runs.push(input)
        const process = new FakeProcess(2000 + processes.length, input.command)
        processes.push(process)
        return process
      }
    },
    resolveProject: async (projectId) =>
      projectId === 'project-1'
        ? { workspaceRoot: '/repo/app' }
        : projectId === 'project-2'
          ? { workspaceRoot: '/repo/other' }
          : null,
    inspect: async (dir) => inspectResult(dir),
    trustStore,
    probe: async () => true,
    emit: (event) => events.push(event)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  processes = []
  runs = []
  prepared = []
  events = []
  trusted = new Set()
  inspectResult = (dir) => inspected(dir, false)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('devServerTerminalId', () => {
  it('is a stable reserved terminal id per project', () => {
    const id = devServerTerminalId('project-1')
    expect(id).toMatch(/^dev-[0-9a-f]{16}$/)
    expect(isReservedTerminalId(id)).toBe(true)
    expect(devServerTerminalId('project-1')).toBe(id)
    expect(devServerTerminalId('project-2')).not.toBe(id)
  })
})

describe('createDevServerService', () => {
  it('describes an idle project: its plan, the exact commands and its trust', async () => {
    inspectResult = (dir) => inspected(dir, true)
    const service = setup()

    expect(await service.get({ projectId: 'project-1' })).toEqual({
      projectId: 'project-1',
      terminalId: devServerTerminalId('project-1'),
      state: { status: 'idle' },
      plan: {
        packageManager: 'pnpm',
        script: 'dev',
        installCommand: 'pnpm install',
        devCommand: 'pnpm run dev',
        needsInstall: true
      },
      problem: null,
      trusted: false
    })
  })

  it('reports why a project cannot run', async () => {
    inspectResult = () => ({ ok: false, code: 'NOT_VITE', message: 'Not a Vite project.' })
    const service = setup()

    expect(await service.get({ projectId: 'project-1' })).toMatchObject({
      plan: null,
      problem: { code: 'NOT_VITE', message: 'Not a Vite project.' }
    })
    await expect(service.start({ projectId: 'project-1' })).rejects.toThrow('Not a Vite project.')
    expect(runs).toEqual([])
  })

  it('rejects unknown projects', async () => {
    const service = setup()

    await expect(service.get({ projectId: 'nope' })).rejects.toThrow('Project not found')
  })

  it('refuses to run a project that was not trusted', async () => {
    const service = setup()

    await expect(service.start({ projectId: 'project-1' })).rejects.toThrow(
      'Trust this project before running its dev server.'
    )
    expect(runs).toEqual([])
    expect(prepared).toEqual([])
  })

  it('installs, then runs the dev script in the project dev server terminal', async () => {
    inspectResult = (dir) => inspected(dir, true)
    const service = setup()
    const terminalId = devServerTerminalId('project-1')

    expect(await service.trust({ projectId: 'project-1' })).toMatchObject({ trusted: true })
    const snapshot = await service.start({ projectId: 'project-1' })
    await vi.advanceTimersByTimeAsync(0)
    processes[0]?.end(0)
    await vi.advanceTimersByTimeAsync(0)
    processes[1]?.out('  ➜  Local:   http://localhost:5173/\r\n')
    await vi.advanceTimersByTimeAsync(0)

    expect(snapshot.state).toEqual({ status: 'installing' })
    expect(prepared).toEqual([{ projectId: 'project-1', terminalId }])
    expect(runs).toEqual([
      { terminalId, command: 'pnpm install' },
      { terminalId, command: 'pnpm run dev' }
    ])
    expect(events.map((event) => [event.projectId, event.state.status])).toEqual([
      ['project-1', 'installing'],
      ['project-1', 'starting'],
      ['project-1', 'running']
    ])
    expect((await service.get({ projectId: 'project-1' })).state).toEqual({
      status: 'running',
      url: 'http://localhost:5173/'
    })
  })

  it('keeps one dev server per project', async () => {
    trusted.add('/repo/app')
    const service = setup()

    await service.start({ projectId: 'project-1' })
    await vi.advanceTimersByTimeAsync(0)
    const again = await service.start({ projectId: 'project-1' })

    expect(again.state).toEqual({ status: 'starting' })
    expect(runs).toHaveLength(1)
  })

  it('stops the whole process group', async () => {
    trusted.add('/repo/app')
    const service = setup()
    await service.start({ projectId: 'project-1' })
    await vi.advanceTimersByTimeAsync(0)

    const stopping = service.stop({ projectId: 'project-1' })
    await vi.advanceTimersByTimeAsync(0)
    const snapshot = await stopping

    expect(processes[0]?.kills).toEqual(['SIGTERM'])
    expect(snapshot.state).toEqual({ status: 'stopped', exitCode: null })
  })

  it('runs projects independently and stops them all on quit', async () => {
    trusted.add('/repo/app')
    trusted.add('/repo/other')
    const service = setup()
    await service.start({ projectId: 'project-1' })
    await service.start({ projectId: 'project-2' })
    await vi.advanceTimersByTimeAsync(0)

    const stopping = service.stopAll()
    await vi.advanceTimersByTimeAsync(0)
    await stopping

    expect(runs.map((run) => run.terminalId)).toEqual([
      devServerTerminalId('project-1'),
      devServerTerminalId('project-2')
    ])
    // Quitting waits for the group SIGKILL: the pty host is disposed right after.
    expect(processes.map((process) => process.kills)).toEqual([
      ['SIGTERM', 'SIGKILL'],
      ['SIGTERM', 'SIGKILL']
    ])
    await expect(service.start({ projectId: 'project-1' })).rejects.toThrow(
      'The app is shutting down.'
    )
  })

  it('stops and forgets a removed project, leaving the others running', async () => {
    trusted.add('/repo/app')
    trusted.add('/repo/other')
    const service = setup()
    await service.start({ projectId: 'project-1' })
    await service.start({ projectId: 'project-2' })
    await vi.advanceTimersByTimeAsync(0)

    const removing = service.removeProject('project-1')
    await vi.advanceTimersByTimeAsync(0)
    await removing

    expect(processes.map((process) => process.kills)).toEqual([['SIGTERM', 'SIGKILL'], []])
    expect(events.at(-1)).toEqual({
      type: 'state',
      projectId: 'project-1',
      state: { status: 'stopped', exitCode: null }
    })
    expect((await service.get({ projectId: 'project-2' })).state.status).not.toBe('stopped')
    // Nothing is left to stop for the removed project.
    await service.stopAll()
    expect(processes[0]?.kills).toEqual(['SIGTERM', 'SIGKILL'])
  })

  it('tells whether a project runs its dev server', async () => {
    trusted.add('/repo/app')
    const service = setup()
    expect(service.isRunning('project-1')).toBe(false)

    await service.start({ projectId: 'project-1' })
    expect(service.isRunning('project-1')).toBe(true)
    expect(service.isRunning('project-2')).toBe(false)

    const stopping = service.stop({ projectId: 'project-1' })
    await vi.advanceTimersByTimeAsync(0)
    await stopping
    expect(service.isRunning('project-1')).toBe(false)
  })

  it('waits on quit for a removal still stopping its dev server', async () => {
    trusted.add('/repo/app')
    const service = setup()
    await service.start({ projectId: 'project-1' })
    await vi.advanceTimersByTimeAsync(0)

    const removing = service.removeProject('project-1')
    const stopping = service.stopAll().then(() => [...(processes[0]?.kills ?? [])])
    await vi.advanceTimersByTimeAsync(0)

    // The group SIGKILL went out before quitting went on to dispose the pty host.
    expect(await stopping).toEqual(['SIGTERM', 'SIGKILL'])
    await removing
  })
})
