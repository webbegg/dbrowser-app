// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  PullRequestDiff,
  PullRequestDiffError,
  PullRequestDiffInput,
  PullRequestDiffResponse
} from '@shared/contracts'
import {
  createPullRequestDiffStore,
  usePullRequestDiff,
  type PullRequestDiffRef,
  type PullRequestDiffView
} from './usePullRequestDiff'

const A: PullRequestDiffRef = { projectId: 'p1', repository: 'owner/repo', number: 1 }
const B: PullRequestDiffRef = { projectId: 'p1', repository: 'owner/repo', number: 2 }

function diff(ref: PullRequestDiffRef, path = `file-${ref.number}.ts`): PullRequestDiff {
  return {
    projectId: ref.projectId,
    repository: ref.repository,
    number: ref.number,
    headSha: 'a'.repeat(40),
    baseSha: 'b'.repeat(40),
    source: 'diff',
    files: [
      {
        path,
        previousPath: null,
        status: 'modified',
        additions: 1,
        deletions: 0,
        patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1 @@\n+x\n`,
        binary: false,
        patchMissing: false
      }
    ],
    additions: 1,
    deletions: 0,
    changedFiles: 1,
    truncated: false
  }
}

function ok(ref: PullRequestDiffRef, path?: string): PullRequestDiffResponse {
  return { ok: true, diff: diff(ref, path), fetchedAt: '2026-10-21T10:00:00Z' }
}

interface Deferred {
  readonly input: PullRequestDiffInput
  resolve(response: PullRequestDiffResponse): void
}

function deferredBridge(): {
  calls: Deferred[]
  getPullRequestDiff: (input: PullRequestDiffInput) => Promise<PullRequestDiffResponse>
} {
  const calls: Deferred[] = []
  return {
    calls,
    getPullRequestDiff: (input) => new Promise((resolve) => calls.push({ input, resolve }))
  }
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
  })
}

describe('createPullRequestDiffStore', () => {
  it('shows loading until the diff lands, then the diff for that pull request', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDiffStore(() => bridge)
    const pending = store.getState().load(A)
    expect(store.getState().view(A)).toMatchObject({ loading: true, diff: null, error: null })
    expect(bridge.calls[0]?.input).toEqual({ projectId: 'p1', repository: 'owner/repo', number: 1 })
    bridge.calls[0]?.resolve(ok(A))
    await pending
    expect(store.getState().view(A)).toMatchObject({
      loading: false,
      error: null,
      fetchedAt: '2026-10-21T10:00:00Z'
    })
    expect(store.getState().view(A).diff?.files[0]?.path).toBe('file-1.ts')
  })

  const errors: ReadonlyArray<PullRequestDiffError> = [
    { kind: 'auth_required', message: 'Connect GitHub.' },
    { kind: 'auth_invalid', message: 'Bad credentials.' },
    { kind: 'rate_limited', message: 'Slow down.', retryAt: '2026-10-21T11:00:00Z' },
    { kind: 'network', message: 'Offline.' },
    { kind: 'failed', message: 'Boom.' },
    { kind: 'not_found', message: 'Gone.' },
    { kind: 'too_large', message: 'Too large.' }
  ]
  it.each(errors)('keeps the $kind error for the pull request it belongs to', async (error) => {
    const store = createPullRequestDiffStore(() => ({
      getPullRequestDiff: async () => ({ ok: false, error })
    }))
    await store.getState().load(A)
    expect(store.getState().view(A)).toMatchObject({ loading: false, diff: null, error })
    expect(store.getState().view(B).error).toBeNull()
  })

  it('reports a failed read when the bridge is missing or the call throws', async () => {
    const missing = createPullRequestDiffStore(() => undefined)
    await missing.getState().load(A)
    expect(missing.getState().view(A).error).toEqual({
      kind: 'failed',
      message: 'Pull requests are only available in the desktop app.'
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const throwing = createPullRequestDiffStore(() => ({
      getPullRequestDiff: async () => {
        throw new Error("Error invoking remote method 'x': TypeError: Invalid pull request number")
      }
    }))
    await throwing.getState().load(A)
    expect(throwing.getState().view(A).error).toEqual({
      kind: 'failed',
      message: 'Invalid pull request number'
    })
  })

  it('asks main once for a diff that is already being read', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDiffStore(() => bridge)
    const first = store.getState().load(A)
    const second = store.getState().load(A)
    expect(bridge.calls).toHaveLength(1)
    bridge.calls[0]?.resolve(ok(A))
    await Promise.all([first, second])
  })

  it('never shows one pull request’s diff for another selected after it', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDiffStore(() => bridge)
    const slow = store.getState().load(A)
    const fast = store.getState().load(B)
    bridge.calls[1]?.resolve(ok(B))
    await fast
    bridge.calls[0]?.resolve(ok(A))
    await slow
    expect(store.getState().view(B).diff?.number).toBe(2)
    expect(store.getState().view(A).diff?.number).toBe(1)
  })

  it('ignores an older read that answers after a refresh', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDiffStore(() => bridge)
    const load = store.getState().load(A)
    const refresh = store.getState().refresh(A)
    expect(bridge.calls).toHaveLength(2)
    expect(bridge.calls[1]?.input).toEqual({ ...A, refresh: true })
    bridge.calls[1]?.resolve(ok(A, 'fresh.ts'))
    await refresh
    bridge.calls[0]?.resolve(ok(A, 'stale.ts'))
    await load
    expect(store.getState().view(A).diff?.files[0]?.path).toBe('fresh.ts')
    expect(store.getState().view(A).refreshing).toBe(false)
  })

  it('refreshes past the cache, keeping the diff on screen, and keeps it beside a failure', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDiffStore(() => bridge)
    const first = store.getState().load(A)
    bridge.calls[0]?.resolve(ok(A, 'old.ts'))
    await first
    const refreshing = store.getState().refresh(A)
    expect(store.getState().view(A)).toMatchObject({ refreshing: true, loading: false })
    expect(store.getState().view(A).diff?.files[0]?.path).toBe('old.ts')
    bridge.calls[1]?.resolve({ ok: false, error: { kind: 'network', message: 'Offline.' } })
    await refreshing
    expect(store.getState().view(A).diff?.files[0]?.path).toBe('old.ts')
    expect(store.getState().view(A).error).toEqual({ kind: 'network', message: 'Offline.' })
    const again = store.getState().refresh(A)
    bridge.calls[2]?.resolve(ok(A, 'new.ts'))
    await again
    expect(store.getState().view(A)).toMatchObject({ refreshing: false, error: null })
    expect(store.getState().view(A).diff?.files[0]?.path).toBe('new.ts')
  })

  it('keeps only the last few diffs', async () => {
    const store = createPullRequestDiffStore(() => ({
      getPullRequestDiff: async (input) => ok(input)
    }))
    for (const number of [1, 2, 3, 4, 5]) await store.getState().load({ ...A, number })
    expect(Object.keys(store.getState().entries)).toHaveLength(4)
    expect(store.getState().view({ ...A, number: 1 }).diff).toBeNull()
    expect(store.getState().view({ ...A, number: 5 }).diff?.number).toBe(5)
  })
})

describe('usePullRequestDiff', () => {
  let root: Root
  let container: HTMLDivElement
  let latest: PullRequestDiffView | null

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
    store: ReturnType<typeof createPullRequestDiffStore>,
    ref: PullRequestDiffRef | null
  ): Promise<void> {
    function Probe(): null {
      latest = usePullRequestDiff(ref, store)
      return null
    }
    await act(async () => root.render(<Probe />))
  }

  it('reads the selected pull request and switches without showing the previous one', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDiffStore(() => bridge)
    await renderWith(store, A)
    expect(latest).toMatchObject({ loading: true, diff: null })
    await renderWith(store, B)
    expect(latest).toMatchObject({ loading: true, diff: null })
    await act(async () => bridge.calls[0]?.resolve(ok(A)))
    await settle()
    expect(latest?.diff).toBeNull()
    await act(async () => bridge.calls[1]?.resolve(ok(B)))
    await settle()
    expect(latest?.diff?.number).toBe(2)
  })

  it('reads nothing while no pull request is selected, and refresh asks again', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDiffStore(() => bridge)
    await renderWith(store, null)
    expect(bridge.calls).toHaveLength(0)
    expect(latest).toMatchObject({ loading: false, diff: null, error: null })
    await renderWith(store, A)
    await act(async () => bridge.calls[0]?.resolve(ok(A)))
    await settle()
    await act(async () => {
      void latest?.refresh()
    })
    expect(bridge.calls[1]?.input).toEqual({ ...A, refresh: true })
  })

  it('keeps the pull request on screen when older reads answer after it', async () => {
    const held = new Map<number, (response: PullRequestDiffResponse) => void>()
    const calls: PullRequestDiffInput[] = []
    const store = createPullRequestDiffStore(() => ({
      getPullRequestDiff: (input) =>
        new Promise((resolve) => {
          calls.push(input)
          if (input.number === 5) resolve(ok(input))
          else held.set(input.number, resolve)
        })
    }))
    for (let number = 1; number <= 5; number++) await renderWith(store, { ...A, number })
    await settle()
    expect(latest?.diff?.number).toBe(5)
    for (let number = 1; number < 5; number++) {
      await act(async () => held.get(number)?.(ok({ ...A, number })))
    }
    await settle()
    expect(latest).toMatchObject({ loading: false, error: null })
    expect(latest?.diff?.number).toBe(5)
    expect(calls).toHaveLength(5)
  })

  it('reads the pull request on screen again when its entry goes missing', async () => {
    const bridge = deferredBridge()
    const store = createPullRequestDiffStore(() => bridge)
    await renderWith(store, A)
    await act(async () => bridge.calls[0]?.resolve(ok(A)))
    await settle()
    await act(async () => store.setState({ entries: {} }))
    expect(latest).toMatchObject({ loading: true, diff: null })
    expect(bridge.calls).toHaveLength(2)
    await act(async () => bridge.calls[1]?.resolve(ok(A)))
    await settle()
    expect(latest?.diff?.number).toBe(1)
  })
})
