// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * One pull request read in full: the GraphQL document and the decoding of its
 * answer. Pure functions; the client that sends it lives elsewhere.
 *
 * Ported from the upstream JSON module (`pullRequestCoreGraphQlQuery`, the
 * check-context selection, `toCheckStatus` and the re-run dedupe) with Effect
 * Schema decoding rewritten as guards. Unlike upstream, only the first hundred
 * check contexts are read; past that the answer says so (`truncated`) rather
 * than walking every page, and the head commit's state is GitHub's own rollup.
 */
import type { PullRequestChecksState } from '@shared/contracts/pullRequest'
import type {
  PullRequestCheck,
  PullRequestCheckBucket,
  PullRequestChecks,
  PullRequestDetail,
  PullRequestRequestedReviewer,
  PullRequestViewerPermission
} from '@shared/contracts/pullRequestDetail'
import {
  isRecord,
  nodesOf,
  nonNegative,
  toActor,
  toLabels,
  toMergeability,
  toMergeStateStatus,
  toReviewDecisionWithReviews,
  toChecksState,
  toState,
  trimmed,
  type Raw
} from './gitHubPullRequestFields'

/** GitHub's ceiling on one connection page. */
const CHECK_CONTEXTS_PAGE = 100

export function pullRequestDetailGraphQlQuery(): string {
  return `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    viewerPermission
    pullRequest(number: $number) {
      id number title url body state isDraft mergeable mergeStateStatus reviewDecision
      additions deletions changedFiles createdAt updatedAt mergedAt closedAt
      headRefName baseRefName headRefOid baseRefOid viewerDidAuthor
      author { login avatarUrl ... on User { name } }
      latestReviews(first: 50) { nodes { state } }
      reviewRequests(first: 100) {
        nodes { requestedReviewer {
          __typename
          ... on User { login name avatarUrl }
          ... on Bot { login avatarUrl }
          ... on Mannequin { login avatarUrl }
          ... on Team { combinedSlug name }
        } }
      }
      labels(first: 100) { nodes { name color } }
      commits(last: 1) { nodes { commit { statusCheckRollup {
        state
        contexts(first: ${CHECK_CONTEXTS_PAGE}) {
          nodes {
            __typename
            ... on StatusContext { context state description targetUrl isRequired(pullRequestNumber: $number) }
            ... on CheckRun {
              name status conclusion startedAt completedAt detailsUrl isRequired(pullRequestNumber: $number)
              checkSuite { workflowRun { workflow { name } } }
            }
          }
          pageInfo { hasNextPage }
        }
      } } } }
    }
  }
}`
}

/** GitHub writes this where a run has not reached that moment yet. */
const UNSET_TIMESTAMP = '0001-01-01T00:00:00Z'
/** Sorts after every real timestamp, so the dedupe keeps a run that has not finished. */
const STILL_RUNNING = '9999-12-31T23:59:59Z'

function upper(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : ''
}

/**
 * Check runs report a `status` plus a `conclusion` once completed; commit
 * statuses report one `state`. A cancelled or timed-out run is a failure, as
 * GitHub's own rollup reads it; an action-required run still waits on someone.
 */
function toBucket(raw: Raw): PullRequestCheckBucket {
  const status = upper(raw.status)
  if (status !== '' && status !== 'COMPLETED') return 'pending'
  switch (upper(raw.conclusion) || upper(raw.state)) {
    case 'SUCCESS':
      return 'passing'
    case 'FAILURE':
    case 'ERROR':
    case 'TIMED_OUT':
    case 'STARTUP_FAILURE':
    case 'CANCELLED':
      return 'failing'
    case 'PENDING':
    case 'EXPECTED':
    case 'ACTION_REQUIRED':
      return 'pending'
    case 'SKIPPED':
      return 'skipped'
    default:
      return 'neutral'
  }
}

function realTimestamp(value: unknown): string | null {
  const at = trimmed(value)
  return at === null || at === UNSET_TIMESTAMP ? null : at
}

function workflowOf(raw: Raw): string | null {
  const suite = isRecord(raw.checkSuite) ? raw.checkSuite : null
  const run = suite && isRecord(suite.workflowRun) ? suite.workflowRun : null
  return run && isRecord(run.workflow) ? trimmed(run.workflow.name) : null
}

/**
 * A workflow re-run, or one triggered by both `push` and `pull_request`, runs
 * a check twice on one commit: only the newest run of each workflow and name
 * is kept, and a run still going outranks one that finished.
 */
function toChecks(contexts: ReadonlyArray<unknown>): ReadonlyArray<PullRequestCheck> {
  const kept = new Map<string, { check: PullRequestCheck; at: string }>()
  for (const node of contexts) {
    if (!isRecord(node)) continue
    const isStatus = node.__typename === 'StatusContext'
    const name = isStatus ? trimmed(node.context) : (trimmed(node.name) ?? trimmed(node.context))
    if (name === null) continue
    const bucket = toBucket(node)
    const workflow = isStatus ? null : workflowOf(node)
    const check: PullRequestCheck = {
      kind: isStatus ? 'status' : 'check-run',
      name,
      workflow,
      bucket,
      description: trimmed(node.description),
      url: trimmed(node.detailsUrl) ?? trimmed(node.targetUrl),
      required: node.isRequired === true
    }
    const at =
      bucket === 'pending'
        ? STILL_RUNNING
        : (realTimestamp(node.completedAt) ?? realTimestamp(node.startedAt) ?? '')
    const key = `${check.kind}\u0000${workflow ?? ''}\u0000${name}`
    const held = kept.get(key)
    if (held === undefined || at >= held.at) kept.set(key, { check, at })
  }
  return [...kept.values()].map((entry) => entry.check)
}

/** A failure outranks anything still running; null rather than passing for no checks at all. */
function rollup(checks: ReadonlyArray<PullRequestCheck>): PullRequestChecksState | null {
  const buckets = new Set(checks.map((check) => check.bucket))
  if (buckets.has('failing')) return 'failing'
  if (buckets.has('pending')) return 'pending'
  return buckets.has('passing') ? 'passing' : null
}

function toChecksDetail(commits: unknown): PullRequestChecks {
  const [last] = nodesOf(commits).slice(-1)
  const commit = isRecord(last) ? last.commit : null
  const statusRollup = isRecord(commit) ? commit.statusCheckRollup : null
  const contexts = isRecord(statusRollup) ? statusRollup.contexts : null
  const items = toChecks(nodesOf(contexts))
  const truncated =
    isRecord(contexts) && isRecord(contexts.pageInfo) && contexts.pageInfo.hasNextPage === true
  // Past the first page a failing check may be unread, so GitHub's own word decides then.
  return { state: truncated ? toChecksState(commits) : rollup(items), items, truncated }
}

function toRequestedReviewers(raw: unknown): ReadonlyArray<PullRequestRequestedReviewer> {
  return nodesOf(raw).flatMap((request): PullRequestRequestedReviewer[] => {
    const reviewer = isRecord(request) ? request.requestedReviewer : null
    if (!isRecord(reviewer)) return []
    if (reviewer.__typename === 'Team') {
      const slug = trimmed(reviewer.combinedSlug)
      return slug === null ? [] : [{ kind: 'team', slug, name: trimmed(reviewer.name) }]
    }
    const actor = toActor(reviewer)
    return actor === null ? [] : [{ kind: 'user', ...actor }]
  })
}

const PERMISSIONS: ReadonlyArray<PullRequestViewerPermission> = [
  'admin',
  'maintain',
  'write',
  'triage',
  'read',
  'none'
]

function toViewerPermission(value: unknown): PullRequestViewerPermission | null {
  const permission = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return PERMISSIONS.find((known) => known === permission) ?? null
}

const SHA = /^[0-9a-f]{40}$/

/**
 * The detail a pull request answer carries, tied to the project that asked;
 * null when the repository has no such pull request, the answer is about
 * another number, or its identity (node id, number, SHAs, timestamps) does
 * not decode. SHAs are kept in lowercase.
 */
export function decodePullRequestDetail(
  body: unknown,
  context: {
    readonly projectId: string
    readonly repository: string
    /** The number asked for; an answer about another pull request is refused. */
    readonly number?: number
  }
): PullRequestDetail | null {
  const data = isRecord(body) ? body.data : null
  const repository = isRecord(data) ? data.repository : null
  const node = isRecord(repository) ? repository.pullRequest : null
  if (!isRecord(repository) || !isRecord(node)) return null
  const nodeId = trimmed(node.id)
  const number = node.number
  const title = trimmed(node.title)
  const url = trimmed(node.url)
  const headSha = trimmed(node.headRefOid)?.toLowerCase() ?? null
  const baseSha = trimmed(node.baseRefOid)?.toLowerCase() ?? null
  const createdAt = trimmed(node.createdAt)
  const updatedAt = trimmed(node.updatedAt)
  if (
    nodeId === null ||
    typeof number !== 'number' ||
    !Number.isSafeInteger(number) ||
    number <= 0 ||
    (context.number !== undefined && number !== context.number) ||
    title === null ||
    url === null ||
    headSha === null ||
    !SHA.test(headSha) ||
    baseSha === null ||
    !SHA.test(baseSha) ||
    createdAt === null ||
    updatedAt === null
  ) {
    return null
  }
  return {
    projectId: context.projectId,
    repository: context.repository,
    number,
    nodeId,
    title,
    url,
    body: typeof node.body === 'string' ? node.body : '',
    state: toState(node),
    isDraft: node.isDraft === true,
    mergeability: toMergeability(node.mergeable),
    mergeStateStatus: toMergeStateStatus(node.mergeStateStatus),
    reviewDecision: toReviewDecisionWithReviews(node.reviewDecision, node.latestReviews),
    author: toActor(node.author),
    headBranch: trimmed(node.headRefName) ?? '',
    baseBranch: trimmed(node.baseRefName) ?? '',
    headSha,
    baseSha,
    additions: nonNegative(node.additions),
    deletions: nonNegative(node.deletions),
    changedFiles: nonNegative(node.changedFiles),
    createdAt,
    updatedAt,
    mergedAt: trimmed(node.mergedAt),
    closedAt: trimmed(node.closedAt),
    labels: toLabels(node.labels),
    requestedReviewers: toRequestedReviewers(node.reviewRequests),
    checks: toChecksDetail(node.commits),
    viewerPermission: toViewerPermission(repository.viewerPermission),
    viewerDidAuthor: node.viewerDidAuthor === true
  }
}
