// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Which files of a pull request the reader has marked viewed on GitHub, and
 * the request that marks or unmarks them. Main reads and writes them with the
 * reader's token; the renderer only ever sees these shapes, and every request
 * it sends is decoded here first.
 */
import {
  decodePullRequestDetailInput,
  type PullRequestDetailError,
  type PullRequestDetailInput
} from './pullRequestDetail'

/**
 * Where one file stands with the reader. `dismissed` is GitHub's word for a
 * file marked viewed that has changed since: it reads as not viewed, and is
 * worth telling apart, since it is the file that moved.
 */
export type PullRequestFileViewedState = 'unviewed' | 'viewed' | 'dismissed'

export interface PullRequestFileViewed {
  readonly path: string
  readonly state: PullRequestFileViewedState
}

/** The same question as the detail: a project, the repository its remote names, a number. */
export type PullRequestViewedFilesInput = PullRequestDetailInput

export interface PullRequestViewedFiles {
  readonly projectId: string
  readonly repository: string
  readonly number: number
  /** GraphQL node id, which the viewed mutations address. */
  readonly nodeId: string
  /** The head commit when the marks were read. */
  readonly headSha: string
  /** The files GitHub reported a state for; a file missing here is unviewed. */
  readonly files: ReadonlyArray<PullRequestFileViewed>
  /** GitHub had more files than were read, so some marks are missing. */
  readonly truncated: boolean
}

export type PullRequestViewedError =
  | PullRequestDetailError
  | {
      /** The token may read the pull request but not mark its files. */
      readonly kind: 'forbidden'
      readonly message: string
    }
  | {
      /** The pull request's head moved since the files on screen were read. */
      readonly kind: 'stale'
      readonly message: string
    }

export type PullRequestViewedFilesResponse =
  | { readonly ok: true; readonly viewed: PullRequestViewedFiles; readonly fetchedAt: string }
  | { readonly ok: false; readonly error: PullRequestViewedError }

/** Files to mark viewed, or to put back, at the head the reader saw. */
export interface PullRequestSetFilesViewedInput {
  readonly projectId: string
  readonly repository: string
  readonly number: number
  readonly paths: ReadonlyArray<string>
  readonly viewed: boolean
  /** The head commit of the diff on screen; a pull request that moved since is refused. */
  readonly headSha: string
}

export type PullRequestSetFilesViewedResponse =
  { readonly ok: true } | { readonly ok: false; readonly error: PullRequestViewedError }

/** The most paths one request carries; a larger batch is sent as several. */
export const PULL_REQUEST_VIEWED_MAX_PATHS = 100

/**
 * A path comes from the renderer, so it is bounded. Not trimmed: a leading or
 * trailing space is a legal part of a file's name, and GitHub keys the mark
 * by the name it gave.
 */
const PATH_MAX_LENGTH = 4096
const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= PATH_MAX_LENGTH &&
    !value.includes('\u0000')
  )
}

/** The request as the renderer sent it, checked field by field; anything else is dropped. */
export function decodePullRequestSetFilesViewedInput(
  value: unknown
): PullRequestSetFilesViewedInput {
  if (!isRecord(value)) throw new TypeError('Invalid viewed files input')
  const { projectId, repository, number } = decodePullRequestDetailInput({
    projectId: value.projectId,
    repository: value.repository,
    number: value.number
  })
  const { paths, viewed, headSha } = value
  if (
    !Array.isArray(paths) ||
    paths.length === 0 ||
    paths.length > PULL_REQUEST_VIEWED_MAX_PATHS ||
    !paths.every(isPath)
  ) {
    throw new TypeError('Invalid viewed file paths')
  }
  if (typeof viewed !== 'boolean') throw new TypeError('Invalid viewed state')
  if (typeof headSha !== 'string' || !COMMIT_SHA.test(headSha)) {
    throw new TypeError('Invalid pull request head')
  }
  return { projectId, repository, number, paths: [...paths], viewed, headSha }
}
