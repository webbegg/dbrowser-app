// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  PullRequestDetail,
  PullRequestDetailError,
  PullRequestDetailInput,
  PullRequestDetailResponse
} from '@shared/contracts'
import {
  createPullRequestDetailStore,
  usePullRequestDetail,
  type PullRequestDetailRef,
  type PullRequestDetailView
} from './usePullRequestDetail'

const A: PullRequestDetailRef = { projectId: 'p1', repository: 'owner/repo', number: 1 }
const B: PullRequestDetailRef = { projectId: 'p1', repository: 'owner/repo', number: 2 }

function detail(ref: PullRequestDetailRef, title = `PR ${ref.number}`): PullRequestDetail {
  return {
    projectId: ref.projectId,
    repository: ref.repository,
    number: ref.number,
    nodeId: `PR_${ref.number}`,
    title,
    url: `https://github.com/${ref.repository}/pull/${ref.number}`,
    body: '',
    state: 'open',
    isDraft: false,
    mergeability: 'mergeable',
    mergeStateStatus: 'clean',
    reviewDecision: null,
    author: null,
    headBranch: 'feature',
    baseBranch: 'main',
    headSha: 'a'.repeat(40),
    baseSha: 'b'.repeat(40),
    additions: 1,
    deletions: 0,
    changedFiles: 1,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-02T00:00:00Z',
    mergedAt: null,
    closedAt: null,
    labels: [],
    requestedReviewers: [],
    checks: { state: null, items: [], truncated: false },
    viewerPermission: 'write',
    viewerDidAuthor: false
  }
}

function ok(ref: PullRequestDetailRef, title?: string): PullRequestDetailResponse {
  return { ok: true, detail: detail(ref, title), fetchedAt: '2026-10-21T10:00:00Z' }
}

interface Deferred {
  readonly input: PullRequestDetailInput
  resolve(response: PullRequestDetailResponse): void
  reject(cause: unknown): void
}

/** A bridge whose answers the test hands out one by one. */
function deferredBridge(): {
  calls: Deferred[]
  getPullRequestDetail: (input: PullRequestDetailInput) => Promise<PullRequestDetailResponse>
} {
  const calls: Deferred[] = []
  return {
    calls,
    getPullRequestDetail: (input) =>
      new Promise((resolve, reject) => calls.push({ input, resolve, reject }))
  }
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
  })
}

describe('createPullRequestDetailStore', () => {
  it('shows loading until the detail lands, then the detail for that pull request', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDetailStore(() => bridge)
    const pending = store.getState().load(A)
    expect(store.getState().view(A)).toMatchObject({ loading: true, detail: null, error: null })
    expect(bridge.calls[0]?.input).toEqual({ projectId: 'p1', repository: 'owner/repo', number: 1 })
    bridge.calls[0]?.resolve(ok(A))
    await pending
    expect(store.getState().view(A)).toMatchObject({
      loading: false,
      error: null,
      fetchedAt: '2026-10-21T10:00:00Z'
    })
    expect(store.getState().view(A).detail?.title).toBe('PR 1')
  })

  const errors: ReadonlyArray<PullRequestDetailError> = [
    { kind: 'auth_required', message: 'Connect GitHub.' },
    { kind: 'auth_invalid', message: 'Bad credentials.' },
    { kind: 'rate_limited', message: 'Slow down.', retryAt: '2026-10-21T11:00:00Z' },
    { kind: 'network', message: 'Offline.' },
    { kind: 'failed', message: 'Boom.' },
    { kind: 'not_found', message: 'Gone.' }
  ]
  it.each(errors)('keeps the $kind error for the pull request it belongs to', async (error) => {
    const store = createPullRequestDetailStore(() => ({
      getPullRequestDetail: async () => ({ ok: false, error })
    }))
    await store.getState().load(A)
    expect(store.getState().view(A)).toMatchObject({ loading: false, detail: null, error })
    expect(store.getState().view(B).error).toBeNull()
  })

  it('reports a failed read when the bridge is missing or the call throws', async () => {
    const missing = createPullRequestDetailStore(() => undefined)
    await missing.getState().load(A)
    expect(missing.getState().view(A).error).toEqual({
      kind: 'failed',
      message: 'Pull requests are only available in the desktop app.'
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const throwing = createPullRequestDetailStore(() => ({
      getPullRequestDetail: async () => {
        throw new Error("Error invoking remote method 'x': TypeError: Invalid pull request number")
      }
    }))
    await throwing.getState().load(A)
    expect(throwing.getState().view(A).error).toEqual({
      kind: 'failed',
      message: 'Invalid pull request number'
    })
  })

  it('asks main once for a pull request that is already being read', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDetailStore(() => bridge)
    const first = store.getState().load(A)
    const second = store.getState().load(A)
    expect(bridge.calls).toHaveLength(1)
    bridge.calls[0]?.resolve(ok(A))
    await Promise.all([first, second])
    expect(store.getState().view(A).detail?.number).toBe(1)
  })

  it('never shows one pull request’s answer for another that was selected after it', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDetailStore(() => bridge)
    const slow = store.getState().load(A)
    const fast = store.getState().load(B)
    bridge.calls[1]?.resolve(ok(B))
    await fast
    bridge.calls[0]?.resolve(ok(A))
    await slow
    expect(store.getState().view(B).detail?.number).toBe(2)
    expect(store.getState().view(A).detail?.number).toBe(1)
  })

  it('refreshes past the cache, keeping the detail on screen until the new one lands', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDetailStore(() => bridge)
    const first = store.getState().load(A)
    bridge.calls[0]?.resolve(ok(A, 'Old title'))
    await first
    const refreshing = store.getState().refresh(A)
    expect(bridge.calls[1]?.input).toEqual({ ...A, refresh: true })
    expect(store.getState().view(A)).toMatchObject({ refreshing: true, loading: false })
    expect(store.getState().view(A).detail?.title).toBe('Old title')
    bridge.calls[1]?.resolve(ok(A, 'New title'))
    await refreshing
    expect(store.getState().view(A)).toMatchObject({ refreshing: false })
    expect(store.getState().view(A).detail?.title).toBe('New title')
  })

  it('keeps the last detail beside the error when a refresh fails', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDetailStore(() => bridge)
    const first = store.getState().load(A)
    bridge.calls[0]?.resolve(ok(A))
    await first
    const refreshing = store.getState().refresh(A)
    bridge.calls[1]?.resolve({ ok: false, error: { kind: 'network', message: 'Offline.' } })
    await refreshing
    expect(store.getState().view(A).detail?.number).toBe(1)
    expect(store.getState().view(A).error).toEqual({ kind: 'network', message: 'Offline.' })
  })

  it('lets a refresh win over an older plain read still in flight', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDetailStore(() => bridge)
    const load = store.getState().load(A)
    const refresh = store.getState().refresh(A)
    expect(bridge.calls).toHaveLength(2)
    bridge.calls[1]?.resolve(ok(A, 'Fresh'))
    await refresh
    bridge.calls[0]?.resolve(ok(A, 'Cached'))
    await load
    expect(store.getState().view(A).detail?.title).toBe('Fresh')
    expect(store.getState().view(A).refreshing).toBe(false)
  })
})

describe('usePullRequestDetail', () => {
  let root: Root
  let container: HTMLDivElement
  let latest: PullRequestDetailView | null

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    latest = null
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function renderWith(
    store: ReturnType<typeof createPullRequestDetailStore>,
    ref: PullRequestDetailRef | null
  ): Promise<void> {
    function Probe(): null {
      latest = usePullRequestDetail(ref, store)
      return null
    }
    await act(async () => root.render(<Probe />))
  }

  it('reads the selected pull request and switches without showing the previous one', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDetailStore(() => bridge)
    await renderWith(store, A)
    expect(latest).toMatchObject({ loading: true, detail: null })
    await renderWith(store, B)
    expect(latest).toMatchObject({ loading: true, detail: null })
    await act(async () => bridge.calls[0]?.resolve(ok(A)))
    await settle()
    expect(latest?.detail).toBeNull()
    await act(async () => bridge.calls[1]?.resolve(ok(B)))
    await settle()
    expect(latest?.detail?.number).toBe(2)
  })

  it('reads nothing while no pull request is selected, and refresh asks again', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDetailStore(() => bridge)
    await renderWith(store, null)
    expect(bridge.calls).toHaveLength(0)
    expect(latest).toMatchObject({ loading: false, detail: null, error: null })
    await renderWith(store, A)
    await act(async () => bridge.calls[0]?.resolve(ok(A)))
    await settle()
    await act(async () => {
      void latest?.refresh()
    })
    expect(bridge.calls[1]?.input).toEqual({ ...A, refresh: true })
  })

  it('keeps the pull request on screen when older reads answer after it', async () => {
    const held = new Map<number, (response: PullRequestDetailResponse) => void>()
    const calls: PullRequestDetailInput[] = []
    const store = createPullRequestDetailStore(() => ({
      getPullRequestDetail: (input) =>
        new Promise((resolve) => {
          calls.push(input)
          if (input.number === 21) resolve(ok(input))
          else held.set(input.number, resolve)
        })
    }))
    for (let number = 1; number <= 21; number++) await renderWith(store, { ...A, number })
    await settle()
    expect(latest?.detail?.number).toBe(21)
    for (let number = 1; number < 21; number++) {
      await act(async () => held.get(number)?.(ok({ ...A, number })))
    }
    await settle()
    expect(latest).toMatchObject({ loading: false, error: null })
    expect(latest?.detail?.number).toBe(21)
    expect(calls).toHaveLength(21)
  })

  it('reads the pull request on screen again when its entry goes missing', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDetailStore(() => bridge)
    await renderWith(store, A)
    await act(async () => bridge.calls[0]?.resolve(ok(A)))
    await settle()
    await act(async () => store.setState({ entries: {} }))
    expect(latest).toMatchObject({ loading: true, detail: null })
    expect(bridge.calls).toHaveLength(2)
    await act(async () => bridge.calls[1]?.resolve(ok(A)))
    await settle()
    expect(latest?.detail?.number).toBe(1)
  })
})
