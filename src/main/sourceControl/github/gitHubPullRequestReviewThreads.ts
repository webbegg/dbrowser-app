// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * A pull request's review threads, and the mutations that reply to one,
 * resolve it or open it again: GraphQL documents and the decoding of their
 * answers. Pure functions; the client that sends them lives elsewhere.
 *
 * Ported from the upstream JSON module (`REVIEW_THREADS_GRAPHQL_QUERY`, its
 * decoder, `REVIEW_THREAD_REPLY_GRAPHQL_MUTATION` and the resolve/unresolve
 * mutations) with Effect Schema decoding rewritten as guards. The read keeps
 * to the threads: no reviewers, reactions or commits ride along. It also asks
 * what the reader may do with each thread (`viewerCan…`) and the range a
 * thread covers. Every id and body travels as a variable.
 */
import type {
  PullRequestReviewThread,
  PullRequestReviewThreadComment
} from '@shared/contracts/pullRequestReviewThreads'
import { isRecord, nodesOf, toActor, trimmed } from './gitHubPullRequestFields'
import type { GraphQlDocument } from './gitHubPullRequestViewed'

/** Threads per page. */
export const REVIEW_THREADS_PAGE_SIZE = 50
/**
 * Comments read with each thread. Fifty threads of fifty comments keeps one
 * page well inside GitHub's node limit; a longer thread says how many more it
 * holds (`commentCount`) and is read in full on GitHub.
 */
export const REVIEW_THREAD_COMMENTS_PER_THREAD = 50

export function pullRequestReviewThreadsGraphQlQuery(): string {
  return `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: ${REVIEW_THREADS_PAGE_SIZE}, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id path line startLine originalLine diffSide isResolved isOutdated
          viewerCanReply viewerCanResolve viewerCanUnresolve
          comments(first: ${REVIEW_THREAD_COMMENTS_PER_THREAD}) {
            totalCount
            nodes { id author { login avatarUrl } body createdAt url }
          }
        }
      }
    }
  }
}`
}

export interface GitHubPullRequestReviewThreadsPage {
  readonly threads: ReadonlyArray<PullRequestReviewThread>
  /** Where the next page starts; null once GitHub has no more. */
  readonly nextCursor: string | null
}

/** A line number GitHub reported; anything else (null once outdated, zero, junk) is none. */
function lineOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

function toComment(raw: unknown): PullRequestReviewThreadComment[] {
  if (!isRecord(raw)) return []
  const id = trimmed(raw.id)
  const createdAt = trimmed(raw.createdAt)
  if (id === null || createdAt === null) return []
  return [
    {
      id,
      author: toActor(raw.author),
      body: typeof raw.body === 'string' ? raw.body : '',
      createdAt,
      url: trimmed(raw.url)
    }
  ]
}

function toThread(raw: unknown): PullRequestReviewThread[] {
  if (!isRecord(raw)) return []
  const id = trimmed(raw.id)
  const path = typeof raw.path === 'string' && raw.path.length > 0 ? raw.path : null
  if (id === null || path === null) return []
  const comments = nodesOf(raw.comments).flatMap(toComment)
  // A thread is its comments; one GitHub gave none of is nothing to show.
  if (comments.length === 0) return []
  const total = isRecord(raw.comments) ? raw.comments.totalCount : undefined
  return [
    {
      id,
      path,
      line: lineOf(raw.line),
      startLine: lineOf(raw.startLine),
      originalLine: lineOf(raw.originalLine),
      side:
        typeof raw.diffSide === 'string' && raw.diffSide.trim().toUpperCase() === 'LEFT'
          ? 'left'
          : 'right',
      isResolved: raw.isResolved === true,
      isOutdated: raw.isOutdated === true,
      // What GitHub does not grant is not offered.
      viewerCanReply: raw.viewerCanReply === true,
      viewerCanResolve: raw.viewerCanResolve === true,
      viewerCanUnresolve: raw.viewerCanUnresolve === true,
      comments,
      commentCount:
        typeof total === 'number' && Number.isSafeInteger(total) && total >= comments.length
          ? total
          : comments.length
    }
  ]
}

/** One page of the read; null when GitHub answered with no such pull request. */
export function decodePullRequestReviewThreadsPage(
  body: unknown
): GitHubPullRequestReviewThreadsPage | null {
  const data = isRecord(body) ? body.data : null
  const repository = isRecord(data) ? data.repository : null
  const node = isRecord(repository) ? repository.pullRequest : null
  if (!isRecord(node) || !isRecord(node.reviewThreads)) return null
  const threads = nodesOf(node.reviewThreads).flatMap(toThread)
  const pageInfo = isRecord(node.reviewThreads.pageInfo) ? node.reviewThreads.pageInfo : {}
  const nextCursor =
    pageInfo.hasNextPage === true && typeof pageInfo.endCursor === 'string'
      ? pageInfo.endCursor
      : null
  return { threads, nextCursor }
}

export function buildReplyToReviewThreadMutation(threadId: string, body: string): GraphQlDocument {
  return {
    query: `mutation($threadId: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $threadId, body: $body }) {
    comment { id }
  }
}`,
    variables: { threadId, body }
  }
}

export function buildSetReviewThreadResolvedMutation(
  threadId: string,
  resolved: boolean
): GraphQlDocument {
  const field = resolved ? 'resolveReviewThread' : 'unresolveReviewThread'
  return {
    query: `mutation($threadId: ID!) {
  ${field}(input: { threadId: $threadId }) { thread { id isResolved } }
}`,
    variables: { threadId }
  }
}
