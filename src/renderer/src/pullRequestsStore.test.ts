import { describe, expect, it, vi } from 'vitest'

import type {
  DesktopBridge,
  PullRequestListResponse,
  PullRequestListResult
} from '@shared/contracts'
import {
  createPullRequestsStore,
  pullRequestListKey,
  type PullRequestListQuestion
} from './pullRequestsStore'

type Bridge = Pick<DesktopBridge, 'listPullRequests' | 'refreshPullRequests' | 'openPullRequestUrl'>

function result(fetchedAt: string, numbers: number[] = []): PullRequestListResult {
  return {
    entries: numbers.map((number) => ({
      provider: 'github',
      host: 'github.com',
      projectId: 'p1',
      projectTitle: 'web',
      repository: 'acme/web',
      number,
      title: `PR ${number}`,
      url: `https://github.com/acme/web/pull/${number}`,
      author: null,
      headBranch: 'feat',
      baseBranch: 'main',
      state: 'open',
      isDraft: false,
      mergeability: 'unknown',
      additions: 0,
      deletions: 0,
      createdAt: fetchedAt,
      updatedAt: fetchedAt,
      viewerReviewRequested: false,
      labels: []
    })),
    viewers: {},
    errors: [],
    truncated: false,
    projectCount: 1,
    repositoryCount: 1,
    fetchedAt
  }
}

function ok(fetchedAt: string, numbers: number[] = []): PullRequestListResponse {
  return { ok: true, result: result(fetchedAt, numbers) }
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const OPEN: PullRequestListQuestion = { workspaceId: 'p1', state: 'open' }
const CLOSED: PullRequestListQuestion = { workspaceId: 'p1', state: 'closed' }
const MERGED: PullRequestListQuestion = { workspaceId: 'p1', state: 'merged' }
/** The same question asked of another workspace. */
const OTHER_OPEN: PullRequestListQuestion = { workspaceId: 'p2', state: 'open' }

describe('pullRequestListKey', () => {
  it('names the question, not whether it was asked in the background', () => {
    expect(pullRequestListKey({ ...OPEN, background: true })).toBe(pullRequestListKey(OPEN))
    expect(pullRequestListKey(OPEN)).not.toBe(pullRequestListKey(CLOSED))
  })

  it('names the workspace the question is about', () => {
    expect(pullRequestListKey(OPEN)).not.toBe(pullRequestListKey(OTHER_OPEN))
  })
})

describe('createPullRequestsStore', () => {
  it('loads a list and remembers which question it answers', async () => {
    const bridge: Bridge = {
      listPullRequests: vi.fn(async () => ok('t1', [1])),
      refreshPullRequests: vi.fn(),
      openPullRequestUrl: vi.fn()
    }
    const store = createPullRequestsStore(() => bridge)
    const loading = store.getState().load(OPEN)
    expect(store.getState()).toMatchObject({ loading: true, key: pullRequestListKey(OPEN) })
    await loading
    expect(store.getState()).toMatchObject({
      loading: false,
      error: null,
      resultKey: pullRequestListKey(OPEN)
    })
    expect(store.getState().result?.entries.map((entry) => entry.number)).toEqual([1])
  })

  it('keeps the rows already read while a new question is in flight, and drops a stale answer', async () => {
    const first = deferred<PullRequestListResponse>()
    const second = deferred<PullRequestListResponse>()
    const answers = [Promise.resolve(ok('t0', [1])), first.promise, second.promise]
    const bridge: Bridge = {
      listPullRequests: vi.fn(() => answers.shift()!),
      refreshPullRequests: vi.fn(),
      openPullRequestUrl: vi.fn()
    }
    const store = createPullRequestsStore(() => bridge)
    await store.getState().load(OPEN)

    const slow = store.getState().load(CLOSED)
    const fast = store.getState().load(MERGED)
    expect(store.getState().result?.fetchedAt).toBe('t0')
    second.resolve(ok('merged', [3]))
    await fast
    first.resolve(ok('closed', [2]))
    await slow
    expect(store.getState()).toMatchObject({
      key: pullRequestListKey(MERGED),
      resultKey: pullRequestListKey(MERGED),
      loading: false
    })
    expect(store.getState().result?.fetchedAt).toBe('merged')
  })

  it('never shows the last workspace rows or error while the next workspace loads', async () => {
    const next = deferred<PullRequestListResponse>()
    const answers = [
      Promise.resolve(ok('t0', [1])),
      Promise.resolve<PullRequestListResponse>({
        ok: false,
        error: { kind: 'network', message: 'Offline.' }
      }),
      next.promise
    ]
    const bridge: Bridge = {
      listPullRequests: vi.fn(() => answers.shift()!),
      refreshPullRequests: vi.fn(),
      openPullRequestUrl: vi.fn()
    }
    const store = createPullRequestsStore(() => bridge)
    await store.getState().load(OPEN)
    await store.getState().load(CLOSED)
    expect(store.getState().result?.fetchedAt).toBe('t0')

    const switching = store.getState().load(OTHER_OPEN)
    expect(store.getState()).toMatchObject({
      key: pullRequestListKey(OTHER_OPEN),
      result: null,
      resultKey: null,
      error: null,
      loading: true
    })
    next.resolve(ok('p2', [9]))
    await switching
    expect(store.getState().result?.entries.map((entry) => entry.number)).toEqual([9])
  })

  it('keeps the last rows when a read fails, and says why', async () => {
    const answers: PullRequestListResponse[] = [
      ok('t0', [1]),
      { ok: false, error: { kind: 'rate_limited', message: 'Rate limited.', retryAt: 't9' } }
    ]
    const bridge: Bridge = {
      listPullRequests: vi.fn(async () => answers.shift()!),
      refreshPullRequests: vi.fn(),
      openPullRequestUrl: vi.fn()
    }
    const store = createPullRequestsStore(() => bridge)
    await store.getState().load(OPEN)
    await store.getState().load({ ...OPEN, background: true })
    expect(store.getState().result?.fetchedAt).toBe('t0')
    expect(store.getState().error).toEqual({
      kind: 'rate_limited',
      message: 'Rate limited.',
      retryAt: 't9'
    })
  })

  it('reads in the background without showing a loading state', async () => {
    const pending = deferred<PullRequestListResponse>()
    const bridge: Bridge = {
      listPullRequests: vi.fn(() => pending.promise),
      refreshPullRequests: vi.fn(),
      openPullRequestUrl: vi.fn()
    }
    const store = createPullRequestsStore(() => bridge)
    const background = store.getState().load({ ...OPEN, background: true })
    expect(store.getState().loading).toBe(false)
    // The workspace stays in the renderer: main reads its own active one.
    expect(bridge.listPullRequests).toHaveBeenCalledWith({ state: 'open', background: true })
    pending.resolve(ok('t1'))
    await background
  })

  it('refreshes through the cache-bypassing call and reports refreshing meanwhile', async () => {
    const pending = deferred<PullRequestListResponse>()
    const bridge: Bridge = {
      listPullRequests: vi.fn(),
      refreshPullRequests: vi.fn(() => pending.promise),
      openPullRequestUrl: vi.fn()
    }
    const store = createPullRequestsStore(() => bridge)
    const refreshing = store.getState().refresh(OPEN)
    expect(store.getState().refreshing).toBe(true)
    pending.resolve(ok('fresh'))
    await refreshing
    expect(store.getState()).toMatchObject({ refreshing: false, error: null })
    expect(bridge.refreshPullRequests).toHaveBeenCalledWith({ state: 'open' })
  })

  it('turns a rejected call into a failed state rather than throwing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const bridge: Bridge = {
      listPullRequests: vi.fn(async () => {
        throw new Error(
          "Error invoking remote method 'desktop:list-pull-requests': TypeError: Invalid pull request state"
        )
      }),
      refreshPullRequests: vi.fn(),
      openPullRequestUrl: vi.fn()
    }
    const store = createPullRequestsStore(() => bridge)
    await store.getState().load(OPEN)
    expect(store.getState().error).toEqual({
      kind: 'failed',
      message: 'Invalid pull request state'
    })
    error.mockRestore()
  })

  it('says the list is desktop-only without a bridge', async () => {
    const store = createPullRequestsStore(() => undefined)
    await store.getState().load(OPEN)
    expect(store.getState().error?.kind).toBe('failed')
    await expect(store.getState().openUrl('https://github.com/a/b/pull/1')).rejects.toThrow()
  })

  it('opens a pull request through the bridge', async () => {
    const bridge: Bridge = {
      listPullRequests: vi.fn(),
      refreshPullRequests: vi.fn(),
      openPullRequestUrl: vi.fn(async () => undefined)
    }
    const store = createPullRequestsStore(() => bridge)
    await store.getState().openUrl('https://github.com/acme/web/pull/1')
    expect(bridge.openPullRequestUrl).toHaveBeenCalledWith('https://github.com/acme/web/pull/1')
  })
})
