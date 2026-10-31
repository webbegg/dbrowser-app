/**
 * The active workspace: the one project dbrowser runs at a time, decided by
 * the main process. Switching stops everything the previous workspace was
 * running; the preview says what that is and whether to ask first.
 */

/** Running work that makes a switch ask before it stops it. */
export type WorkspaceBusy = 'devServer' | 'busyTerminal' | 'agentDriving'

/** Everything a switch can stop: busy work, plus what stops quietly. */
export type WorkspaceCloses = WorkspaceBusy | 'idleTerminals' | 'browser' | 'prReview'

/** The steps a switch runs, in order, to stop the previous workspace. */
export const WORKSPACE_TEARDOWN_STEPS = [
  'automation',
  'browser',
  'devServer',
  'terminals',
  'prReview'
] as const

export type WorkspaceTeardownStep = (typeof WORKSPACE_TEARDOWN_STEPS)[number]

export interface WorkspaceSwitchPreview {
  readonly from: string | null
  readonly to: string | null
  /** Everything that will stop, busy or not. */
  readonly closes: readonly WorkspaceCloses[]
  /** What makes the switch ask first. */
  readonly blockers: readonly WorkspaceBusy[]
  /** `blockers.length > 0`. */
  readonly needsConfirm: boolean
}

export interface WorkspaceTeardownFailure {
  readonly step: WorkspaceTeardownStep
  readonly message: string
}

export interface WorkspaceSwitchResult {
  /** The active workspace after the switch: always the target. */
  readonly activeProjectId: string | null
  /** Teardown steps of the previous workspace that failed; the switch still happened. */
  readonly failures: readonly WorkspaceTeardownFailure[]
}

export interface ActiveWorkspaceSnapshot {
  readonly activeProjectId: string | null
}

/** A switch or preview target: a project id, or `null` for no active workspace. */
export interface WorkspaceTargetInput {
  readonly projectId: string | null
}

/** Project ids are store-generated; anything longer is not one of them. */
export const MAX_WORKSPACE_PROJECT_ID_LENGTH = 200

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isProjectId(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= MAX_WORKSPACE_PROJECT_ID_LENGTH
  )
}

export function decodeWorkspaceTargetInput(value: unknown): WorkspaceTargetInput | null {
  if (!isRecord(value)) return null
  const { projectId } = value
  if (projectId === null) return { projectId: null }
  return isProjectId(projectId) ? { projectId } : null
}

/** Decodes a pushed snapshot; a malformed one is dropped by the listener. */
export function decodeActiveWorkspaceSnapshot(value: unknown): ActiveWorkspaceSnapshot | null {
  if (!isRecord(value)) return null
  const { activeProjectId } = value
  if (activeProjectId === null) return { activeProjectId: null }
  return isProjectId(activeProjectId) ? { activeProjectId } : null
}
