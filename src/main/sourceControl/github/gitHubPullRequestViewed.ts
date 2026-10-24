// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Which files of a pull request the reader has marked viewed, and the
 * mutation that marks or unmarks them: GraphQL documents and the decoding of
 * their answers. Pure functions; the client that sends them lives elsewhere.
 *
 * Ported from the upstream JSON module (`PULL_REQUEST_FILES_VIEWED_GRAPHQL_QUERY`,
 * its decoder and `buildSetFilesViewedGraphQlMutation` with the aliased
 * document builder) with Effect Schema decoding rewritten as guards. The read
 * also asks for the pull request's node id, which the mutation addresses, and
 * its head, so a mark is only written for the head the reader saw.
 */
import type {
  PullRequestFileViewed,
  PullRequestFileViewedState
} from '@shared/contracts/pullRequestViewed'
import { isRecord, nodesOf, trimmed } from './gitHubPullRequestFields'

/** GitHub's ceiling on one connection page. */
export const FILES_VIEWED_PAGE_SIZE = 100

const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/**
 * The REST files endpoint the patch is read from carries no viewed state,
 * so this is a read of its own, a page of files at a time.
 */
export function pullRequestFilesViewedGraphQlQuery(): string {
  return `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id headRefOid
      files(first: ${FILES_VIEWED_PAGE_SIZE}, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { path viewerViewedState }
      }
    }
  }
}`
}

export interface GitHubPullRequestFilesViewedPage {
  readonly nodeId: string
  /** Lowercase. */
  readonly headSha: string
  readonly files: ReadonlyArray<PullRequestFileViewed>
  /** Where the next page starts; null once GitHub has no more. */
  readonly nextCursor: string | null
}

/** Anything GitHub does not name is read as unviewed, the state that asks least of the reader. */
function toViewedState(raw: unknown): PullRequestFileViewedState {
  switch (typeof raw === 'string' ? raw.trim().toUpperCase() : '') {
    case 'VIEWED':
      return 'viewed'
    case 'DISMISSED':
      return 'dismissed'
    default:
      return 'unviewed'
  }
}

/** One page of the read; null when GitHub answered with no such pull request. */
export function decodePullRequestFilesViewedPage(
  body: unknown
): GitHubPullRequestFilesViewedPage | null {
  const data = isRecord(body) ? body.data : null
  const repository = isRecord(data) ? data.repository : null
  const node = isRecord(repository) ? repository.pullRequest : null
  if (!isRecord(node) || !isRecord(node.files)) return null
  const nodeId = trimmed(node.id)
  const headSha = trimmed(node.headRefOid)?.toLowerCase() ?? null
  if (nodeId === null || headSha === null || !COMMIT_SHA.test(headSha)) return null
  const files = nodesOf(node.files).flatMap((file): PullRequestFileViewed[] =>
    isRecord(file) && typeof file.path === 'string' && file.path.length > 0
      ? [{ path: file.path, state: toViewedState(file.viewerViewedState) }]
      : []
  )
  const pageInfo = isRecord(node.files.pageInfo) ? node.files.pageInfo : {}
  const nextCursor =
    pageInfo.hasNextPage === true && typeof pageInfo.endCursor === 'string'
      ? pageInfo.endCursor
      : null
  return { nodeId, headSha, files, nextCursor }
}

export interface GraphQlDocument {
  readonly query: string
  readonly variables: Readonly<Record<string, unknown>>
}

/**
 * One document that marks (or unmarks) every path, rather than one request
 * each. GitHub has no bulk form of `markFileAsViewed` / `unmarkFileAsViewed`,
 * which each take a single path, so the batch travels as aliased fields
 * (`f0`, `f1`, …). Every path is a variable of its own: nothing a path holds is
 * written into the document.
 */
export function buildSetFilesViewedMutation(
  pullRequestId: string,
  paths: ReadonlyArray<string>,
  viewed: boolean
): GraphQlDocument {
  const field = viewed ? 'markFileAsViewed' : 'unmarkFileAsViewed'
  const declarations = ['$pullRequestId: ID!']
  const variables: Record<string, unknown> = { pullRequestId }
  const fields = paths.map((path, index) => {
    const alias = `f${index}`
    declarations.push(`$${alias}_path: String!`)
    variables[`${alias}_path`] = path
    return `  ${alias}: ${field}(input: { pullRequestId: $pullRequestId, path: $${alias}_path }) { clientMutationId }`
  })
  return {
    query: `mutation(${declarations.join(', ')}) {\n${fields.join('\n')}\n}`,
    variables
  }
}
