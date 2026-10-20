import { describe, expect, it } from 'vitest'

import type { DevServerPlan, DevServerSnapshot, DevServerState } from '@shared/contracts/devServer'
import {
  applyDevServerSnapshot,
  applyDevServerState,
  devServerControl,
  devServerHasOutput,
  devServerStatusLabel,
  EMPTY_DEV_SERVER,
  trustPromptCommands,
  type DevServerEntry
} from './devServerStore.logic'

const PLAN: DevServerPlan = {
  packageManager: 'pnpm',
  script: 'dev',
  installCommand: 'pnpm install',
  devCommand: 'pnpm run dev',
  needsInstall: true
}

function snapshot(overrides: Partial<DevServerSnapshot> = {}): DevServerSnapshot {
  return {
    projectId: 'project-1',
    terminalId: 'dev-0123456789abcdef',
    state: { status: 'idle' },
    plan: PLAN,
    problem: null,
    trusted: true,
    ...overrides
  }
}

function entry(state: DevServerState): DevServerEntry {
  return applyDevServerSnapshot(EMPTY_DEV_SERVER, snapshot({ state }), { keepState: false })
}

describe('devServerStatusLabel', () => {
  it.each<[DevServerState, string]>([
    [{ status: 'idle' }, 'Not running'],
    [{ status: 'installing' }, 'Installing dependencies…'],
    [{ status: 'starting' }, 'Starting…'],
    [{ status: 'running', url: 'http://localhost:5173/' }, 'Running'],
    [{ status: 'stopped', exitCode: null }, 'Stopped'],
    [{ status: 'error', code: 'DEV_EXITED', message: 'x', exitCode: 1 }, 'Failed']
  ])('labels %j as %s', (state, label) => {
    expect(devServerStatusLabel(state)).toBe(label)
  })
})

describe('devServerControl', () => {
  it('offers Run for a runnable project that is not running', () => {
    expect(devServerControl(entry({ status: 'idle' }))).toEqual({ action: 'run', disabled: false })
    expect(
      devServerControl(
        entry({ status: 'error', code: 'URL_TIMEOUT', message: 'x', exitCode: null })
      )
    ).toEqual({ action: 'run', disabled: false })
  })

  it('offers Stop while installing, starting or running', () => {
    expect(devServerControl(entry({ status: 'installing' }))).toEqual({
      action: 'stop',
      disabled: false
    })
    expect(devServerControl(entry({ status: 'running', url: 'http://localhost:5173/' }))).toEqual({
      action: 'stop',
      disabled: false
    })
  })

  it('is disabled while an action is pending or the project cannot run', () => {
    expect(devServerControl({ ...entry({ status: 'idle' }), pending: 'start' })).toEqual({
      action: 'run',
      disabled: true
    })
    expect(devServerControl({ ...entry({ status: 'starting' }), pending: 'stop' })).toEqual({
      action: 'stop',
      disabled: true
    })
    const cannotRun = applyDevServerSnapshot(
      EMPTY_DEV_SERVER,
      snapshot({ plan: null, problem: { code: 'NOT_VITE', message: 'Not Vite.' } }),
      { keepState: false }
    )
    expect(devServerControl(cannotRun)).toEqual({ action: 'run', disabled: true })
    expect(devServerControl(EMPTY_DEV_SERVER)).toEqual({ action: 'run', disabled: true })
  })
})

describe('devServerHasOutput', () => {
  it('is false only before the first run', () => {
    expect(devServerHasOutput({ status: 'idle' })).toBe(false)
    expect(devServerHasOutput({ status: 'installing' })).toBe(true)
    expect(devServerHasOutput({ status: 'stopped', exitCode: 0 })).toBe(true)
  })
})

describe('trustPromptCommands', () => {
  it('lists the install command (when it runs) and the dev command', () => {
    expect(trustPromptCommands(PLAN)).toEqual([
      { command: 'pnpm install', note: 'Runs first: node_modules is missing.' },
      { command: 'pnpm run dev', note: 'Starts the dev server.' }
    ])
    expect(trustPromptCommands({ ...PLAN, needsInstall: false })).toEqual([
      { command: 'pnpm install', note: 'Runs whenever node_modules is missing.' },
      { command: 'pnpm run dev', note: 'Starts the dev server.' }
    ])
  })
})

describe('applyDevServerSnapshot', () => {
  it('takes the info and the state of the snapshot', () => {
    const next = applyDevServerSnapshot(
      EMPTY_DEV_SERVER,
      snapshot({ state: { status: 'starting' } }),
      {
        keepState: false
      }
    )
    expect(next).toEqual({
      state: { status: 'starting' },
      info: {
        terminalId: 'dev-0123456789abcdef',
        plan: PLAN,
        problem: null,
        trusted: true
      },
      pending: null,
      run: 1,
      loadError: null
    })
  })

  it('keeps a state pushed while the snapshot was in flight', () => {
    const current: DevServerEntry = { ...EMPTY_DEV_SERVER, state: { status: 'installing' } }
    const next = applyDevServerSnapshot(current, snapshot({ state: { status: 'idle' } }), {
      keepState: true
    })
    expect(next.state).toEqual({ status: 'installing' })
    expect(next.info?.trusted).toBe(true)
  })
})

describe('applyDevServerState', () => {
  it('counts a new run each time an inactive dev server becomes active', () => {
    let current = applyDevServerState(EMPTY_DEV_SERVER, { status: 'installing' })
    expect(current.run).toBe(1)
    current = applyDevServerState(current, { status: 'starting' })
    current = applyDevServerState(current, { status: 'running', url: 'http://localhost:5173/' })
    expect(current.run).toBe(1)
    current = applyDevServerState(current, { status: 'stopped', exitCode: null })
    current = applyDevServerState(current, { status: 'starting' })
    expect(current).toMatchObject({ state: { status: 'starting' }, run: 2 })
  })

  it('returns the same entry when the state did not change', () => {
    const current = applyDevServerState(EMPTY_DEV_SERVER, { status: 'starting' })
    expect(applyDevServerState(current, { status: 'starting' })).toBe(current)
  })
})
