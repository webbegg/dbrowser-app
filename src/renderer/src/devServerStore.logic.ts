/**
 * Pure helpers behind `devServerStore`: folding snapshots and pushed states
 * into a project's entry, and what the run/stop control and the trust prompt
 * show. No React, no bridge, so each rule is unit-tested.
 */
import {
  isDevServerActive,
  type DevServerPlan,
  type DevServerProblem,
  type DevServerSnapshot,
  type DevServerState
} from '@shared/contracts/devServer'

export type DevServerAction = 'start' | 'stop' | 'trust'

/** What the renderer knows about a project's dev server besides its state. */
export interface DevServerInfo {
  readonly terminalId: string
  readonly plan: DevServerPlan | null
  readonly problem: DevServerProblem | null
  readonly trusted: boolean
}

export interface DevServerEntry {
  readonly state: DevServerState
  /** `null` until the first snapshot answered. */
  readonly info: DevServerInfo | null
  /** The action in flight, which disables the control. */
  readonly pending: DevServerAction | null
}

export const EMPTY_DEV_SERVER: DevServerEntry = {
  state: { status: 'idle' },
  info: null,
  pending: null
}

/**
 * The entry after a snapshot answered. `keepState` keeps the current state
 * when one was pushed while the snapshot was in flight: the push is newer.
 */
export function applyDevServerSnapshot(
  entry: DevServerEntry,
  snapshot: DevServerSnapshot,
  options: { readonly keepState: boolean }
): DevServerEntry {
  return {
    ...entry,
    state: options.keepState ? entry.state : snapshot.state,
    info: {
      terminalId: snapshot.terminalId,
      plan: snapshot.plan,
      problem: snapshot.problem,
      trusted: snapshot.trusted
    }
  }
}

export function devServerStatusLabel(state: DevServerState): string {
  switch (state.status) {
    case 'idle':
      return 'Not running'
    case 'installing':
      return 'Installing dependencies…'
    case 'starting':
      return 'Starting…'
    case 'running':
      return 'Running'
    case 'stopped':
      return 'Stopped'
    case 'error':
      return 'Failed'
  }
}

/** The run/stop button: Stop while active, Run otherwise; disabled while busy or unrunnable. */
export function devServerControl(entry: DevServerEntry): {
  readonly action: 'run' | 'stop'
  readonly disabled: boolean
} {
  if (isDevServerActive(entry.state)) return { action: 'stop', disabled: entry.pending !== null }
  return { action: 'run', disabled: entry.pending !== null || !entry.info?.plan }
}

/** Whether main holds output for the dev server: every run, finished or not, keeps it. */
export function devServerHasOutput(state: DevServerState): boolean {
  return state.status !== 'idle'
}

/** The exact commands the trust prompt lists, with when each runs. */
export function trustPromptCommands(
  plan: DevServerPlan
): Array<{ readonly command: string; readonly note: string }> {
  return [
    {
      command: plan.installCommand,
      note: plan.needsInstall
        ? 'Runs first: node_modules is missing.'
        : 'Runs whenever node_modules is missing.'
    },
    { command: plan.devCommand, note: 'Starts the dev server.' }
  ]
}
