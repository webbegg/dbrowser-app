// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  PullRequestReplyToReviewThreadInput,
  PullRequestReviewThread,
  PullRequestReviewThreadsInput,
  PullRequestReviewThreadsResponse,
  PullRequestReviewThreadWriteResponse,
  PullRequestSetReviewThreadResolvedInput
} from '@shared/contracts/pullRequestReviewThreads'
import { createPullRequestReadStore } from './pullRequestReadStore'
import {
  REVIEW_THREADS_READ_ONLY_MESSAGE,
  createPullRequestReviewThreadsStore,
  usePullRequestReviewThreads,
  type PullRequestReviewThreadsView
} from './usePullRequestReviewThreads'

const REF = { projectId: 'p1', repository: 'owner/repo', number: 7 }
const OTHER = { ...REF, number: 8 }

function thread(id: string, patch: Partial<PullRequestReviewThread> = {}): PullRequestReviewThread {
  return {
    id,
    path: 'a.ts',
    line: 1,
    startLine: null,
    originalLine: 1,
    side: 'right',
    isResolved: false,
    isOutdated: false,
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: true,
    comments: [
      { id: `${id}_c`, author: null, body: 'Hm.', createdAt: '2026-10-20T00:00:00Z', url: null }
    ],
    commentCount: 1,
    ...patch
  }
}

interface Pending<I> {
  readonly input: I
  resolve(response: PullRequestReviewThreadWriteResponse): void
}

function bridge(): {
  reads: PullRequestReviewThreadsInput[]
  replies: Pending<PullRequestReplyToReviewThreadInput>[]
  resolves: Pending<PullRequestSetReviewThreadResolvedInput>[]
  threads: PullRequestReviewThread[]
  store: ReturnType<typeof createPullRequestReviewThreadsStore>
  send: {
    reply: (
      input: PullRequestReplyToReviewThreadInput
    ) => Promise<PullRequestReviewThreadWriteResponse>
    setResolved: (
      input: PullRequestSetReviewThreadResolvedInput
    ) => Promise<PullRequestReviewThreadWriteResponse>
  }
} {
  const state = {
    reads: [] as PullRequestReviewThreadsInput[],
    replies: [] as Pending<PullRequestReplyToReviewThreadInput>[],
    resolves: [] as Pending<PullRequestSetReviewThreadResolvedInput>[],
    threads: [thread('T1'), thread('T2', { isResolved: true })]
  }
  const store = createPullRequestReviewThreadsStore(() => ({
    getPullRequestReviewThreads: async (input): Promise<PullRequestReviewThreadsResponse> => {
      state.reads.push(input)
      return {
        ok: true,
        threads: { ...REF, number: input.number, threads: state.threads, truncated: false },
        fetchedAt: '2026-10-21T10:00:00Z'
      }
    }
  }))
  return {
    ...state,
    store,
    send: {
      reply: (input) => new Promise((resolve) => state.replies.push({ input, resolve })),
      setResolved: (input) => new Promise((resolve) => state.resolves.push({ input, resolve }))
    }
  }
}

function threadAt(id: string, isResolved: boolean): PullRequestReviewThread {
  return {
    id,
    path: 'a.ts',
    line: 1,
    startLine: null,
    originalLine: 1,
    side: 'right',
    isResolved,
    isOutdated: false,
    viewerCanReply: true,
    viewerCanResolve: !isResolved,
    viewerCanUnresolve: isResolved,
    comments: [
      { id: `${id}_c`, author: null, body: 'Hm.', createdAt: '2026-10-20T00:00:00Z', url: null }
    ],
    commentCount: 1
  }
}

let root: Root
let container: HTMLDivElement
let latest: PullRequestReviewThreadsView | undefined

function Harness({
  pullRequest = REF,
  fake
}: {
  pullRequest?: typeof REF
  fake: ReturnType<typeof bridge>
}): null {
  const view = usePullRequestReviewThreads(pullRequest, { store: fake.store, send: fake.send })
  useEffect(() => {
    latest = view
  })
  return null
}

async function render(fake: ReturnType<typeof bridge>, pullRequest = REF): Promise<void> {
  await act(async () => root.render(<Harness fake={fake} pullRequest={pullRequest} />))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  root = createRoot(container)
  latest = undefined
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

describe('usePullRequestReviewThreads', () => {
  it('reads the threads of the pull request on screen, and again past the cache on refresh', async () => {
    const fake = bridge()
    await render(fake)
    expect(latest?.threads.map((entry) => entry.id)).toEqual(['T1', 'T2'])
    expect(latest?.loading).toBe(false)
    expect(latest?.readOnlyReason).toBeNull()
    expect(fake.reads).toEqual([REF])
    await act(async () => latest?.refresh())
    expect(fake.reads).toEqual([REF, { ...REF, refresh: true }])
  })

  it('replies with the body as written, clears the draft and reads the threads again', async () => {
    const fake = bridge()
    await render(fake)
    act(() => latest?.setDraft('T1', 'On it.'))
    expect(latest?.draft('T1')).toBe('On it.')
    let result: Promise<unknown> | undefined
    act(() => {
      result = latest?.reply('T1', '  On it.\n')
    })
    expect(fake.replies.map((entry) => entry.input)).toEqual([
      { ...REF, threadId: 'T1', body: '  On it.\n' }
    ])
    await act(async () => fake.replies[0]!.resolve({ ok: true }))
    await expect(result).resolves.toEqual({ ok: true })
    expect(latest?.draft('T1')).toBe('')
    expect(fake.reads).toEqual([REF, { ...REF, refresh: true }])
  })

  it('keeps the draft when a reply fails, says why, and reads the threads again', async () => {
    const fake = bridge()
    await render(fake)
    act(() => latest?.setDraft('T1', 'On it.'))
    let result: Promise<unknown> | undefined
    act(() => {
      result = latest?.reply('T1', 'On it.')
    })
    await act(async () =>
      fake.replies[0]!.resolve({ ok: false, error: { kind: 'network', message: 'Offline.' } })
    )
    await expect(result).resolves.toEqual({ ok: false, message: 'Offline.' })
    expect(latest?.draft('T1')).toBe('On it.')
    expect(latest?.readOnlyReason).toBeNull()
    expect(fake.reads).toHaveLength(2)
  })

  it('turns to a read-only state when GitHub says the token cannot write', async () => {
    const fake = bridge()
    await render(fake)
    let result: Promise<unknown> | undefined
    act(() => {
      result = latest?.setResolved('T1', true)
    })
    expect(fake.resolves.map((entry) => entry.input)).toEqual([
      { ...REF, threadId: 'T1', resolved: true }
    ])
    await act(async () =>
      fake.resolves[0]!.resolve({
        ok: false,
        error: { kind: 'forbidden', message: 'GitHub did not let this token resolve.' }
      })
    )
    await expect(result).resolves.toEqual({
      ok: false,
      message: REVIEW_THREADS_READ_ONLY_MESSAGE
    })
    expect(latest?.readOnlyReason).toBe(REVIEW_THREADS_READ_ONLY_MESSAGE)
    expect(REVIEW_THREADS_READ_ONLY_MESSAGE).toBe(
      'This token can’t write to pull requests. Give it “Pull requests: Read and write” in Settings → Source control.'
    )
    // A read-only token sends nothing more.
    await act(async () => {
      await expect(latest?.reply('T1', 'x')).resolves.toEqual({
        ok: false,
        message: REVIEW_THREADS_READ_ONLY_MESSAGE
      })
    })
    expect(fake.replies).toHaveLength(0)
  })

  it('answers a write that throws with its message rather than rejecting', async () => {
    const fake = bridge()
    fake.send.setResolved = async () => {
      throw new Error('IPC down')
    }
    await render(fake)
    await act(async () => {
      await expect(latest?.setResolved('T1', false)).resolves.toEqual({
        ok: false,
        message: 'IPC down'
      })
    })
  })

  it('starts each pull request with its own drafts, open threads and write access', async () => {
    const fake = bridge()
    await render(fake)
    act(() => {
      latest?.setDraft('T1', 'draft for #7')
      latest?.setExpanded('T2', true)
    })
    act(() => void latest?.reply('T1', 'x'))
    await act(async () =>
      fake.replies[0]!.resolve({ ok: false, error: { kind: 'forbidden', message: 'No.' } })
    )
    expect(latest?.readOnlyReason).not.toBeNull()
    await render(fake, OTHER)
    expect(latest?.draft('T1')).toBe('')
    expect(latest?.isExpanded('T2')).toBeUndefined()
    expect(latest?.readOnlyReason).toBeNull()
    expect(fake.reads.at(-1)).toEqual(OTHER)
  })

  it('turns read-only when another review write says the token cannot write', async () => {
    const fake = bridge()
    await render(fake)
    act(() => latest?.markReadOnly())
    expect(latest?.readOnlyReason).toBe(REVIEW_THREADS_READ_ONLY_MESSAGE)
    await expect(latest?.reply('T1', 'x')).resolves.toEqual({
      ok: false,
      message: REVIEW_THREADS_READ_ONLY_MESSAGE
    })
    expect(fake.replies).toHaveLength(0)
    await render(fake, OTHER)
    expect(latest?.readOnlyReason).toBeNull()
  })

  it('ignores an answer for a pull request the reader has left', async () => {
    const fake = bridge()
    await render(fake)
    act(() => latest?.setDraft('T1', 'kept'))
    act(() => void latest?.reply('T1', 'kept'))
    await render(fake, OTHER)
    await act(async () =>
      fake.replies[0]!.resolve({ ok: false, error: { kind: 'forbidden', message: 'No.' } })
    )
    expect(latest?.readOnlyReason).toBeNull()
  })
})

describe('usePullRequestReviewThreads after a write', () => {
  it('shows what GitHub holds after a write even when a refresh was already in flight', async () => {
    // GitHub's state: T1 open until the resolve lands.
    let resolvedOnGitHub = false
    const reads: PullRequestReviewThreadsInput[] = []
    const held: Array<() => void> = []
    let hold = false
    const store = createPullRequestReviewThreadsStore(() => ({
      getPullRequestReviewThreads: (input): Promise<PullRequestReviewThreadsResponse> => {
        reads.push(input)
        // The answer reflects GitHub at the moment the read started.
        const answer: PullRequestReviewThreadsResponse = {
          ok: true,
          threads: { ...REF, threads: [threadAt('T1', resolvedOnGitHub)], truncated: false },
          fetchedAt: '2026-10-21T10:00:00Z'
        }
        if (!hold) return Promise.resolve(answer)
        return new Promise((resolve) => held.push(() => resolve(answer)))
      }
    }))
    const pendingWrites: Array<(response: PullRequestReviewThreadWriteResponse) => void> = []
    const send = {
      reply: async () => ({ ok: true }) as const,
      setResolved: () =>
        new Promise<PullRequestReviewThreadWriteResponse>((resolve) => pendingWrites.push(resolve))
    }
    function Harness(): null {
      const view = usePullRequestReviewThreads(REF, { store, send })
      useEffect(() => {
        latest = view
      })
      return null
    }
    await act(async () => root.render(<Harness />))
    expect(latest?.threads[0]?.isResolved).toBe(false)

    // The reader clicks refresh (a slow read), then Resolve.
    hold = true
    act(() => latest?.refresh())
    let result: Promise<unknown> | undefined
    act(() => {
      result = latest?.setResolved('T1', true)
    })
    // The resolve lands on GitHub and main answers ok before the slow read returns.
    resolvedOnGitHub = true
    hold = false
    await act(async () => pendingWrites.shift()!({ ok: true }))
    await expect(result).resolves.toEqual({ ok: true })
    // The slow read, started before the write, now returns the old state.
    await act(async () => held.shift()!())
    await act(async () => undefined)
    // Expected: a read started after the write, and the thread shown resolved.
    expect(reads.length).toBeGreaterThanOrEqual(3)
    expect(latest?.threads[0]?.isResolved).toBe(true)
  })

  it('shows both of two quick resolves once each write has answered', async () => {
    const onGitHub = new Map([
      ['T1', false],
      ['T2', false]
    ])
    const reads: PullRequestReviewThreadsInput[] = []
    const held: Array<() => void> = []
    let hold = false
    const store = createPullRequestReviewThreadsStore(() => ({
      getPullRequestReviewThreads: (input): Promise<PullRequestReviewThreadsResponse> => {
        reads.push(input)
        const answer: PullRequestReviewThreadsResponse = {
          ok: true,
          threads: {
            ...REF,
            threads: [threadAt('T1', onGitHub.get('T1')!), threadAt('T2', onGitHub.get('T2')!)],
            truncated: false
          },
          fetchedAt: '2026-10-21T10:00:00Z'
        }
        if (!hold) return Promise.resolve(answer)
        return new Promise((resolve) => held.push(() => resolve(answer)))
      }
    }))
    const pendingWrites: Array<(response: PullRequestReviewThreadWriteResponse) => void> = []
    const send = {
      reply: async () => ({ ok: true }) as const,
      setResolved: () =>
        new Promise<PullRequestReviewThreadWriteResponse>((resolve) => pendingWrites.push(resolve))
    }
    function Harness(): null {
      const view = usePullRequestReviewThreads(REF, { store, send })
      useEffect(() => {
        latest = view
      })
      return null
    }
    await act(async () => root.render(<Harness />))
    let a: Promise<unknown> | undefined
    let b: Promise<unknown> | undefined
    act(() => {
      a = latest?.setResolved('T1', true)
      b = latest?.setResolved('T2', true)
    })
    // T1 lands; its re-read (slow: many threads) starts.
    onGitHub.set('T1', true)
    hold = true
    await act(async () => pendingWrites.shift()!({ ok: true }))
    await a
    // T2 lands while that read is still running.
    onGitHub.set('T2', true)
    hold = false
    await act(async () => pendingWrites.shift()!({ ok: true }))
    await b
    await act(async () => held.shift()!())
    await act(async () => undefined)
    expect(latest?.threads.map((t) => t.isResolved)).toEqual([true, true])
  })
})

describe('createPullRequestReadStore', () => {
  it('still joins a read in flight for a load or a refresh; only a reread starts its own', async () => {
    const held: Array<() => void> = []
    const requests: Array<{ refresh?: boolean }> = []
    const store = createPullRequestReadStore<
      { kind: 'failed'; message: string },
      { ok: true; fetchedAt: string; value: number },
      {
        value: number | null
        fetchedAt: string | null
        error: { kind: 'failed'; message: string } | null
        loading: boolean
        refreshing: boolean
      }
    >({
      maxEntries: 4,
      empty: { value: null, fetchedAt: null, error: null, loading: false, refreshing: false },
      hasAnswer: (entry) => entry.value !== null,
      request: (input) => {
        requests.push(input)
        const value = requests.length
        return new Promise((resolve) =>
          held.push(() => resolve({ ok: true, fetchedAt: `t${value}`, value }))
        )
      },
      answer: (response) => ({ value: response.value }),
      failed: (message) => ({ kind: 'failed', message }),
      logLabel: 'test read'
    })
    const state = store.getState()
    const load = state.load(REF)
    const joinedLoad = state.load(REF)
    const refresh = state.refresh(REF)
    const joinedRefresh = state.refresh(REF)
    expect(requests).toEqual([REF, { ...REF, refresh: true }])
    const reread = state.reread(REF)
    expect(requests).toEqual([REF, { ...REF, refresh: true }, { ...REF, refresh: true }])
    // The reread answers first; the older refresh landing after it is dropped.
    held[2]!()
    await reread
    held[1]!()
    held[0]!()
    await Promise.all([load, joinedLoad, refresh, joinedRefresh])
    expect(store.getState().view(REF).value).toBe(3)
  })
})
