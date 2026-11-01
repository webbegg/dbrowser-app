/** Words for the workspace switch: what it stops, and what could not stop. */
import type {
  WorkspaceCloses,
  WorkspaceTeardownFailure,
  WorkspaceTeardownStep
} from '@shared/contracts'

const STOPS: Record<WorkspaceCloses, string> = {
  devServer: 'The dev server',
  busyTerminal: 'Terminals running a command',
  idleTerminals: 'Idle terminals',
  agentDriving: 'The agent driving the browser',
  browser: 'The browser',
  prReview: 'The pull request review'
}

const STEPS: Record<WorkspaceTeardownStep, string> = {
  automation: 'the agent session',
  browser: 'the browser',
  devServer: 'the dev server',
  terminals: 'the terminals',
  prReview: 'the pull request review'
}

/** One line per thing the switch stops, in the preview's order. */
export function describeSwitchStops(closes: readonly WorkspaceCloses[]): string[] {
  return closes.map((entry) => STOPS[entry])
}

/** The failed steps as one phrase: "the dev server and the agent session". */
export function describeFailures(failures: readonly WorkspaceTeardownFailure[]): string {
  const names = failures.map((failure) => STEPS[failure.step])
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
