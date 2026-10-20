// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Live progress of a Git URL clone. The main process keeps this in memory
 * only: a finished clone is dropped after a short grace period, a failed or
 * cancelled one stays until it is retried or dismissed, and an app restart
 * forgets in-flight clones.
 *
 * dbrowser changes from the upstream contract: plain TypeScript types instead
 * of Effect schemas; a clone is keyed by its own `cloneId`, because the
 * project is only added once the clone succeeds (`projectId` is set then);
 * no provider lookup, so no `repository` field.
 */

/** Producers clamp free text to these before publishing. */
export const PROJECT_CLONE_DETAIL_MAX_LENGTH = 200
export const PROJECT_CLONE_ERROR_MAX_LENGTH = 1000

/** Follows git's own clone phases as they appear on stderr, in order. */
export type ProjectCloneStage = 'connecting' | 'counting' | 'receiving' | 'resolving' | 'checkout'

export type ProjectClonePhase = 'running' | 'done' | 'failed' | 'cancelled'

export interface ProjectCloneSnapshot {
  readonly cloneId: string
  /** Credential-free; safe to show. */
  readonly remoteUrl: string
  /** Absolute `<parent>/<repo>` folder git clones into. */
  readonly destinationPath: string
  readonly phase: ProjectClonePhase
  readonly stage: ProjectCloneStage
  /** Percent of the current stage, parsed from git's progress lines. */
  readonly percent: number | null
  /** Trailing text from the progress line, typically transfer size and rate. */
  readonly detail: string | null
  /** Human readable reason when phase is failed. */
  readonly error: string | null
  /** The project added for the cloned folder, once phase is done. */
  readonly projectId: string | null
  /** ISO timestamps. */
  readonly startedAt: string
  readonly endedAt: string | null
  /** Increases with every change, across all clones. */
  readonly sequence: number
}

/** What the Git URL source asks for: the URL and the folder to clone into. */
export interface ProjectCloneStartInput {
  /** As typed or pasted (`owner/repo` shorthand is expanded); may carry credentials. */
  readonly remoteUrl: string
  /** An existing folder (`~` is expanded); the clone goes in `<parentPath>/<repo>`. */
  readonly parentPath: string
}

function projectCloneStageLabel(stage: ProjectCloneStage): string {
  switch (stage) {
    case 'connecting':
      return 'Connecting'
    case 'counting':
      return 'Counting objects'
    case 'receiving':
      return 'Receiving objects'
    case 'resolving':
      return 'Resolving deltas'
    case 'checkout':
      return 'Checking out files'
  }
}

/** Display name for a clone: the folder being cloned into. */
export function projectCloneDisplayName(
  snapshot: Pick<ProjectCloneSnapshot, 'destinationPath'>
): string {
  const segments = snapshot.destinationPath.split(/[/\\]/).filter((segment) => segment.length > 0)
  return segments[segments.length - 1] ?? snapshot.destinationPath
}

/** One-line progress summary: `Receiving objects · 45% · 12.3 MiB | 5.0 MiB/s`. */
export function projectCloneProgressSummary(
  snapshot: Pick<ProjectCloneSnapshot, 'stage' | 'percent' | 'detail'>
): string {
  const parts = [projectCloneStageLabel(snapshot.stage)]
  if (snapshot.percent !== null) parts.push(`${snapshot.percent}%`)
  if (snapshot.detail) parts.push(snapshot.detail)
  return parts.join(' · ')
}
