import { describe, expect, it } from 'vitest'

import { decodePullRequestDetail, pullRequestDetailGraphQlQuery } from './gitHubPullRequestDetail'

function checkRun(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    __typename: 'CheckRun',
    name: 'test',
    status: 'COMPLETED',
    conclusion: 'SUCCESS',
    startedAt: '2026-10-20T10:00:00Z',
    completedAt: '2026-10-20T10:05:00Z',
    detailsUrl: 'https://github.com/acme/app/actions/runs/1',
    isRequired: false,
    checkSuite: { workflowRun: { workflow: { name: 'CI' } } },
    ...overrides
  }
}

function answer(
  pullRequest: Record<string, unknown> | null,
  repository: Record<string, unknown> = {}
): unknown {
  return {
    data: {
      repository: {
        viewerPermission: 'WRITE',
        ...repository,
        pullRequest:
          pullRequest === null
            ? null
            : {
                id: 'PR_kwDO123',
                number: 42,
                title: 'Add review panel',
                url: 'https://github.com/acme/app/pull/42',
                body: 'Adds **the panel**.',
                state: 'OPEN',
                isDraft: false,
                mergeable: 'MERGEABLE',
                reviewDecision: 'REVIEW_REQUIRED',
                additions: 120,
                deletions: 8,
                changedFiles: 6,
                createdAt: '2026-10-19T09:00:00Z',
                updatedAt: '2026-10-20T11:00:00Z',
                mergedAt: null,
                closedAt: null,
                headRefName: 'feat/review',
                baseRefName: 'main',
                headRefOid: 'a'.repeat(40),
                baseRefOid: 'b'.repeat(40),
                viewerDidAuthor: false,
                author: { login: 'octocat', name: 'The Octocat', avatarUrl: 'https://a/1' },
                latestReviews: { nodes: [] },
                reviewRequests: {
                  nodes: [
                    {
                      requestedReviewer: {
                        __typename: 'User',
                        login: 'bilal',
                        name: null,
                        avatarUrl: null
                      }
                    },
                    {
                      requestedReviewer: {
                        __typename: 'Team',
                        combinedSlug: 'acme/web',
                        name: 'Web'
                      }
                    },
                    { requestedReviewer: null }
                  ]
                },
                labels: { nodes: [{ name: 'ui', color: 'a2eeef' }] },
                commits: {
                  nodes: [
                    {
                      commit: {
                        statusCheckRollup: {
                          state: 'FAILURE',
                          contexts: {
                            nodes: [
                              checkRun(),
                              checkRun({ name: 'lint', conclusion: 'FAILURE', isRequired: true }),
                              {
                                __typename: 'StatusContext',
                                context: 'deploy/preview',
                                state: 'PENDING',
                                description: 'Building',
                                targetUrl: 'https://deploy/1',
                                isRequired: false
                              }
                            ],
                            pageInfo: { hasNextPage: false }
                          }
                        }
                      }
                    }
                  ]
                },
                ...pullRequest
              }
      }
    }
  }
}

describe('pullRequestDetailGraphQlQuery', () => {
  it('asks for the node id, both SHAs and the check contexts', () => {
    const query = pullRequestDetailGraphQlQuery()
    expect(query).toContain('headRefOid')
    expect(query).toContain('baseRefOid')
    expect(query).toMatch(/pullRequest\(number: \$number\) \{\s+id /)
    expect(query).toContain('statusCheckRollup')
    expect(query).toContain('isRequired(pullRequestNumber: $number)')
  })
})

describe('decodePullRequestDetail', () => {
  it('decodes the detail fields', () => {
    const detail = decodePullRequestDetail(answer({}), { projectId: 'p1', repository: 'acme/app' })
    expect(detail).toMatchObject({
      projectId: 'p1',
      repository: 'acme/app',
      number: 42,
      nodeId: 'PR_kwDO123',
      title: 'Add review panel',
      body: 'Adds **the panel**.',
      state: 'open',
      isDraft: false,
      mergeability: 'mergeable',
      reviewDecision: 'review-required',
      author: { login: 'octocat', name: 'The Octocat', avatarUrl: 'https://a/1' },
      headBranch: 'feat/review',
      baseBranch: 'main',
      headSha: 'a'.repeat(40),
      baseSha: 'b'.repeat(40),
      additions: 120,
      deletions: 8,
      changedFiles: 6,
      mergedAt: null,
      closedAt: null,
      labels: [{ name: 'ui', color: 'a2eeef' }],
      viewerPermission: 'write',
      viewerDidAuthor: false
    })
  })

  it('lists user and team reviewers and skips a request with no reviewer', () => {
    const detail = decodePullRequestDetail(answer({}), { projectId: 'p1', repository: 'acme/app' })
    expect(detail?.requestedReviewers).toEqual([
      { kind: 'user', login: 'bilal', name: null, avatarUrl: null },
      { kind: 'team', slug: 'acme/web', name: 'Web' }
    ])
  })

  it('folds every check into a bucket and rolls them up', () => {
    const detail = decodePullRequestDetail(answer({}), { projectId: 'p1', repository: 'acme/app' })
    expect(detail?.checks).toEqual({
      state: 'failing',
      truncated: false,
      items: [
        {
          kind: 'check-run',
          name: 'test',
          workflow: 'CI',
          bucket: 'passing',
          description: null,
          url: 'https://github.com/acme/app/actions/runs/1',
          required: false
        },
        {
          kind: 'check-run',
          name: 'lint',
          workflow: 'CI',
          bucket: 'failing',
          description: null,
          url: 'https://github.com/acme/app/actions/runs/1',
          required: true
        },
        {
          kind: 'status',
          name: 'deploy/preview',
          workflow: null,
          bucket: 'pending',
          description: 'Building',
          url: 'https://deploy/1',
          required: false
        }
      ]
    })
  })

  it.each([
    [{ status: 'IN_PROGRESS', conclusion: null }, 'pending'],
    [{ conclusion: 'CANCELLED' }, 'failing'],
    [{ conclusion: 'TIMED_OUT' }, 'failing'],
    [{ conclusion: 'ACTION_REQUIRED' }, 'pending'],
    [{ conclusion: 'SKIPPED' }, 'skipped'],
    [{ conclusion: 'NEUTRAL' }, 'neutral']
  ])('reads a check run %o as %s', (overrides, bucket) => {
    const body = answer({
      commits: {
        nodes: [
          {
            commit: {
              statusCheckRollup: {
                contexts: { nodes: [checkRun(overrides)], pageInfo: { hasNextPage: false } }
              }
            }
          }
        ]
      }
    })
    const detail = decodePullRequestDetail(body, { projectId: 'p1', repository: 'acme/app' })
    expect(detail?.checks.items.map((check) => check.bucket)).toEqual([bucket])
  })

  it('keeps only the newest run of a re-run check, and a running one over a finished one', () => {
    const body = answer({
      commits: {
        nodes: [
          {
            commit: {
              statusCheckRollup: {
                state: 'PENDING',
                contexts: {
                  nodes: [
                    checkRun({ conclusion: 'FAILURE', completedAt: '2026-10-20T10:05:00Z' }),
                    checkRun({ conclusion: 'SUCCESS', completedAt: '2026-10-20T11:05:00Z' }),
                    checkRun({ name: 'build', conclusion: 'SUCCESS' }),
                    checkRun({
                      name: 'build',
                      status: 'QUEUED',
                      conclusion: null,
                      completedAt: null
                    }),
                    checkRun({
                      name: 'build',
                      checkSuite: { workflowRun: { workflow: { name: 'Release' } } }
                    })
                  ],
                  pageInfo: { hasNextPage: true }
                }
              }
            }
          }
        ]
      }
    })
    const detail = decodePullRequestDetail(body, { projectId: 'p1', repository: 'acme/app' })
    expect(detail?.checks.items.map((check) => [check.workflow, check.name, check.bucket])).toEqual(
      [
        ['CI', 'test', 'passing'],
        ['CI', 'build', 'pending'],
        ['Release', 'build', 'passing']
      ]
    )
    expect(detail?.checks.state).toBe('pending')
    expect(detail?.checks.truncated).toBe(true)
  })

  it('reports no checks as a null state', () => {
    const detail = decodePullRequestDetail(answer({ commits: { nodes: [] } }), {
      projectId: 'p1',
      repository: 'acme/app'
    })
    expect(detail?.checks).toEqual({ state: null, items: [], truncated: false })
  })

  it('reads merged and closed pull requests, and an empty body', () => {
    const detail = decodePullRequestDetail(
      answer({
        state: 'MERGED',
        mergedAt: '2026-10-21T08:00:00Z',
        closedAt: '2026-10-21T08:00:00Z',
        body: null
      }),
      { projectId: 'p1', repository: 'acme/app' }
    )
    expect(detail).toMatchObject({
      state: 'merged',
      mergedAt: '2026-10-21T08:00:00Z',
      closedAt: '2026-10-21T08:00:00Z',
      body: ''
    })
  })

  it('leaves an unknown viewer permission null', () => {
    const detail = decodePullRequestDetail(answer({}, { viewerPermission: null }), {
      projectId: 'p1',
      repository: 'acme/app'
    })
    expect(detail?.viewerPermission).toBeNull()
  })

  it('answers null when the pull request is missing or its identity does not decode', () => {
    const input = { projectId: 'p1', repository: 'acme/app' }
    expect(decodePullRequestDetail(answer(null), input)).toBeNull()
    expect(decodePullRequestDetail(answer({ id: null }), input)).toBeNull()
    expect(decodePullRequestDetail(answer({ headRefOid: 42 }), input)).toBeNull()
    expect(decodePullRequestDetail({ data: null }, input)).toBeNull()
    expect(decodePullRequestDetail('nope', input)).toBeNull()
  })

  it('answers null when the pull request is not the number that was asked for', () => {
    expect(
      decodePullRequestDetail(answer({}), { projectId: 'p1', repository: 'acme/app', number: 41 })
    ).toBeNull()
    expect(
      decodePullRequestDetail(answer({}), { projectId: 'p1', repository: 'acme/app', number: 42 })
    ).not.toBeNull()
  })

  it('writes commit SHAs in lowercase and refuses ones that are not 40 hex digits', () => {
    const input = { projectId: 'p1', repository: 'acme/app' }
    const detail = decodePullRequestDetail(
      answer({ headRefOid: ` ${'A'.repeat(40)} `, baseRefOid: 'B'.repeat(40) }),
      input
    )
    expect(detail).toMatchObject({ headSha: 'a'.repeat(40), baseSha: 'b'.repeat(40) })
    for (const sha of ['a'.repeat(39), 'a'.repeat(41), 'g'.repeat(40), 'a'.repeat(64)]) {
      expect(decodePullRequestDetail(answer({ headRefOid: sha }), input)).toBeNull()
    }
  })

  it('ignores prototype keys in the answer', () => {
    const body: unknown = JSON.parse(
      JSON.stringify(answer({})).replace('"title"', '"__proto__":{"polluted":true},"title"')
    )
    const detail = decodePullRequestDetail(body, { projectId: 'p1', repository: 'acme/app' })
    expect(detail?.title).toBe('Add review panel')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it("takes GitHub's own rollup when the contexts run past the first page", () => {
    const passingPage = (state: string, hasNextPage: boolean): unknown =>
      answer({
        commits: {
          nodes: [
            {
              commit: {
                statusCheckRollup: {
                  state,
                  contexts: { nodes: [checkRun()], pageInfo: { hasNextPage } }
                }
              }
            }
          ]
        }
      })
    const input = { projectId: 'p1', repository: 'acme/app' }
    expect(decodePullRequestDetail(passingPage('FAILURE', true), input)?.checks).toMatchObject({
      state: 'failing',
      truncated: true
    })
    expect(decodePullRequestDetail(passingPage('PENDING', true), input)?.checks.state).toBe(
      'pending'
    )
    // A complete page is read check by check, so a re-run that passed is not a failure.
    expect(decodePullRequestDetail(passingPage('FAILURE', false), input)?.checks.state).toBe(
      'passing'
    )
  })
})
