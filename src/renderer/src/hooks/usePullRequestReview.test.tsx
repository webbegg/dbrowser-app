// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  PullRequestSubmitReviewInput,
  PullRequestSubmitReviewResponse
} from '@shared/contracts/pullRequestReview'
import type {
  PullRequestReviewThread,
  PullRequestReviewThreadsResponse
} from '@shared/contracts/pullRequestReviewThreads'
import {
  REVIEW_COMPOSER_BOX,
  connectPullRequestReview,
  createPullRequestReviewStore,
  usePullRequestReview,
  type PullRequestReviewStore,
  type PullRequestReviewView
} from './usePullRequestReview'
import {
  REVIEW_THREADS_READ_ONLY_MESSAGE,
  createPullRequestReviewThreadsStore,
  usePullRequestReviewThreads,
  type PullRequestReviewThreadsView
} from './usePullRequestReviewThreads'

const REF = { projectId: 'p1', repository: 'owner/repo', number: 7 }
const OTHER = { ...REF, number: 8 }
const HEAD = 'a'.repeat(40)
const MOVED = 'c'.repeat(40)

interface Fake {
  store: PullRequestReviewStore
  sent: Array<{
    input: PullRequestSubmitReviewInput
    resolve: (response: PullRequestSubmitReviewResponse) => void
  }>
  send: (input: PullRequestSubmitReviewInput) => Promise<PullRequestSubmitReviewResponse>
  threadsReread: ReturnType<typeof vi.fn<(ref: typeof REF) => Promise<void>>>
  detailReread: ReturnType<typeof vi.fn<(ref: typeof REF) => Promise<void>>>
  markReadOnly: ReturnType<typeof vi.fn<() => void>>
}

function fake(): Fake {
  const sent: Fake['sent'] = []
  return {
    store: createPullRequestReviewStore(),
    sent,
    send: (input) => new Promise((resolve) => sent.push({ input, resolve })),
    threadsReread: vi.fn<(ref: typeof REF) => Promise<void>>(async () => undefined),
    detailReread: vi.fn<(ref: typeof REF) => Promise<void>>(async () => undefined),
    markReadOnly: vi.fn<() => void>()
  }
}

interface FakeReviewBridge {
  reports: Array<string | null>
  closedListeners: Set<(projectId: string) => void>
  reportWorkspaceReview: (projectId: string | null) => void
  onWorkspaceReviewClosed: (listener: (projectId: string) => void) => () => void
}

function fakeReviewBridge(): FakeReviewBridge {
  const reports: Array<string | null> = []
  const closedListeners = new Set<(projectId: string) => void>()
  return {
    reports,
    closedListeners,
    reportWorkspaceReview: (projectId) => reports.push(projectId),
    onWorkspaceReviewClosed: (listener) => {
      closedListeners.add(listener)
      return () => closedListeners.delete(listener)
    }
  }
}

let root: Root
let latest: PullRequestReviewView | undefined

function Harness({
  fake: f,
  pullRequest,
  headSha,
  readOnlyReason
}: {
  fake: Fake
  pullRequest: typeof REF
  headSha: string | null
  readOnlyReason: string | null
}): null {
  const view = usePullRequestReview(pullRequest, {
    headSha,
    threads: { readOnlyReason, markReadOnly: f.markReadOnly },
    store: f.store,
    send: f.send,
    threadsStore: { getState: () => ({ reread: f.threadsReread }) },
    detailStore: { getState: () => ({ reread: f.detailReread }) }
  })
  useEffect(() => {
    latest = view
  })
  return null
}

async function render(
  f: Fake,
  options: {
    pullRequest?: typeof REF
    headSha?: string | null
    readOnlyReason?: string | null
  } = {}
): Promise<void> {
  await act(async () =>
    root.render(
      <Harness
        fake={f}
        pullRequest={options.pullRequest ?? REF}
        headSha={options.headSha === undefined ? HEAD : options.headSha}
        readOnlyReason={options.readOnlyReason ?? null}
      />
    )
  )
}

/** Opens the composer at a line and adds the comment written there. */
function comment(line: number, body: string, startLine?: number): void {
  act(() =>
    latest?.startComment({
      path: 'a.ts',
      side: 'right',
      line,
      ...(startLine === undefined ? {} : { startLine })
    })
  )
  act(() => latest?.addComment(body))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.createElement('div'))
  latest = undefined
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('usePullRequestReview', () => {
  it('opens a composer at a line, keeps its text, and adds it as a pending comment', async () => {
    const f = fake()
    await render(f)
    expect(latest?.commentDisabledReason).toBeNull()
    act(() => latest?.startComment({ path: 'a.ts', side: 'right', line: 3, startLine: 1 }))
    expect(latest?.composer).toEqual({ path: 'a.ts', side: 'right', line: 3, startLine: 1 })
    act(() => latest?.setText(REVIEW_COMPOSER_BOX, 'Half written'))
    expect(latest?.text(REVIEW_COMPOSER_BOX)).toBe('Half written')
    act(() => latest?.addComment('  '))
    expect(latest?.comments).toEqual([])
    act(() => latest?.addComment('Why these?'))
    expect(latest?.composer).toBeNull()
    expect(latest?.text(REVIEW_COMPOSER_BOX)).toBe('')
    expect(latest?.comments).toEqual([
      {
        id: expect.any(String),
        path: 'a.ts',
        side: 'right',
        line: 3,
        startLine: 1,
        body: 'Why these?'
      }
    ])
  })

  it('edits and removes pending comments before the review is sent', async () => {
    const f = fake()
    await render(f)
    comment(1, 'First')
    comment(2, 'Second')
    const [first, second] = latest!.comments
    act(() => latest?.updateComment(first!.id, 'First, edited'))
    act(() => latest?.removeComment(second!.id))
    expect(latest?.comments.map((entry) => entry.body)).toEqual(['First, edited'])
  })

  it('sends one review with every pending comment at the head on screen, then clears and reads again', async () => {
    const f = fake()
    await render(f)
    comment(1, 'One')
    comment(5, 'Range', 3)
    act(() => latest?.setBody('Summary'))
    let result: Promise<unknown> | undefined
    act(() => {
      result = latest?.submit('REQUEST_CHANGES')
    })
    expect(latest?.sending).toBe('REQUEST_CHANGES')
    expect(f.sent.map((entry) => entry.input)).toEqual([
      {
        ...REF,
        headSha: HEAD,
        event: 'REQUEST_CHANGES',
        body: 'Summary',
        comments: [
          { path: 'a.ts', side: 'right', line: 1, body: 'One' },
          { path: 'a.ts', side: 'right', line: 5, startLine: 3, body: 'Range' }
        ]
      }
    ])
    await act(async () => f.sent[0]!.resolve({ ok: true, state: 'CHANGES_REQUESTED' }))
    await expect(result).resolves.toEqual({ ok: true })
    expect(latest?.comments).toEqual([])
    expect(latest?.body).toBe('')
    expect(latest?.sending).toBeNull()
    expect(f.threadsReread).toHaveBeenCalledWith(REF)
    expect(f.detailReread).toHaveBeenCalledWith(REF)
  })

  it('keeps the pending comments and the summary when the review fails, and says why', async () => {
    const f = fake()
    await render(f)
    comment(1, 'One')
    act(() => latest?.setBody('Summary'))
    let result: Promise<unknown> | undefined
    act(() => {
      result = latest?.submit('COMMENT')
    })
    await act(async () =>
      f.sent[0]!.resolve({
        ok: false,
        error: { kind: 'stale', message: 'This pull request changed.' }
      })
    )
    await expect(result).resolves.toEqual({ ok: false, message: 'This pull request changed.' })
    expect(latest?.comments.map((entry) => entry.body)).toEqual(['One'])
    expect(latest?.body).toBe('Summary')
    expect(latest?.error).toBe('This pull request changed.')
    expect(f.threadsReread).toHaveBeenCalledTimes(1)
    expect(f.markReadOnly).not.toHaveBeenCalled()
  })

  it('turns the pull request read-only when GitHub says the token cannot write', async () => {
    const f = fake()
    await render(f)
    comment(1, 'One')
    let result: Promise<unknown> | undefined
    act(() => {
      result = latest?.submit('APPROVE')
    })
    await act(async () =>
      f.sent[0]!.resolve({ ok: false, error: { kind: 'forbidden', message: 'No.' } })
    )
    await expect(result).resolves.toEqual({
      ok: false,
      message: REVIEW_THREADS_READ_ONLY_MESSAGE
    })
    expect(f.markReadOnly).toHaveBeenCalledTimes(1)
    expect(latest?.comments).toHaveLength(1)
  })

  it('sends nothing while the token is known to be read-only, or for an empty comment', async () => {
    const f = fake()
    await render(f, { readOnlyReason: REVIEW_THREADS_READ_ONLY_MESSAGE })
    expect(latest?.commentDisabledReason).toBe(REVIEW_THREADS_READ_ONLY_MESSAGE)
    await expect(latest?.submit('APPROVE')).resolves.toEqual({
      ok: false,
      message: REVIEW_THREADS_READ_ONLY_MESSAGE
    })
    await render(f)
    let result: Promise<unknown> | undefined
    act(() => {
      result = latest?.submit('COMMENT')
    })
    await expect(result).resolves.toEqual({
      ok: false,
      message: 'Write a summary or at least one comment to send this review.'
    })
    expect(f.sent).toHaveLength(0)
  })

  it('drops pending comments written on an older head and says how many', async () => {
    const f = fake()
    await render(f)
    comment(1, 'One')
    comment(2, 'Two')
    act(() => latest?.setBody('Summary'))
    act(() => latest?.startComment({ path: 'a.ts', side: 'right', line: 3 }))
    await render(f, { headSha: MOVED })
    expect(latest?.comments).toEqual([])
    expect(latest?.composer).toBeNull()
    expect(latest?.discarded).toBe(2)
    expect(latest?.body).toBe('Summary')
    act(() => latest?.dismissDiscarded())
    expect(latest?.discarded).toBe(0)
  })

  it('keeps each pull request’s draft apart, and keeps it while the tab is away', async () => {
    const f = fake()
    await render(f)
    comment(1, 'For #7')
    await render(f, { pullRequest: OTHER })
    expect(latest?.comments).toEqual([])
    await act(async () => root.unmount())
    root = createRoot(document.createElement('div'))
    await render(f)
    expect(latest?.comments.map((entry) => entry.body)).toEqual(['For #7'])
  })

  it('tells main which workspace holds an unsent review, once per change', async () => {
    const f = fake()
    const bridge = fakeReviewBridge()
    const disconnect = connectPullRequestReview(f.store, bridge)
    expect(bridge.reports).toEqual([null])

    await render(f)
    act(() => latest?.startComment({ path: 'a.ts', side: 'right', line: 1 }))
    expect(bridge.reports).toEqual([null, 'p1'])
    act(() => latest?.addComment('Pending'))
    act(() => latest?.setBody('Summary'))
    expect(bridge.reports).toEqual([null, 'p1'])

    act(() => latest?.setBody(''))
    act(() => latest?.removeComment(latest.comments[0]!.id))
    expect(bridge.reports).toEqual([null, 'p1', null])

    disconnect()
    comment(2, 'After disconnect')
    expect(bridge.reports).toEqual([null, 'p1', null])
    expect(bridge.closedListeners.size).toBe(0)
  })

  it('drops the review main closes, keeping every other workspace’s', async () => {
    const f = fake()
    const FOREIGN = { ...REF, projectId: 'p2' }
    const bridge = fakeReviewBridge()
    connectPullRequestReview(f.store, bridge)
    await render(f)
    comment(1, 'For p1')
    act(() => latest?.startComment({ path: 'a.ts', side: 'right', line: 2 }))
    act(() => latest?.setText(REVIEW_COMPOSER_BOX, 'Half written in p1'))
    await render(f, { pullRequest: FOREIGN })
    comment(1, 'For p2')

    act(() => bridge.closedListeners.forEach((listener) => listener('p1')))

    expect(latest?.comments.map((entry) => entry.body)).toEqual(['For p2'])
    expect(bridge.reports.at(-1)).toBe('p2')
    await render(f)
    expect(latest?.comments).toEqual([])
    expect(latest?.composer).toBeNull()
    expect(latest?.text(REVIEW_COMPOSER_BOX)).toBe('')
  })

  it('cannot comment before the diff’s head is known', async () => {
    const f = fake()
    await render(f, { headSha: null })
    expect(latest?.commentDisabledReason).toBe(
      'The head commit of these changes is unknown. Refresh to review them.'
    )
  })

  it('keeps a comment added while the review was sending, and clears what was sent', async () => {
    const f = fake()
    await render(f)
    comment(1, 'Sent')
    act(() => latest?.setBody('Summary'))
    let result: Promise<unknown> | undefined
    act(() => {
      result = latest?.submit('COMMENT')
    })
    comment(5, 'Added while sending')
    await act(async () => f.sent[0]!.resolve({ ok: true, state: 'COMMENTED' }))
    await result
    expect(latest?.comments.map((entry) => entry.body)).toEqual(['Added while sending'])
    expect(latest?.body).toBe('')
  })

  it('clears the draft of the pull request the review was for, not the one the reader moved to', async () => {
    const f = fake()
    await render(f)
    comment(3, 'On #7')
    let result: Promise<unknown> | undefined
    act(() => {
      result = latest?.submit('COMMENT')
    })
    await render(f, { pullRequest: OTHER })
    comment(4, 'On #8')
    await act(async () => f.sent[0]!.resolve({ ok: true, state: 'COMMENTED' }))
    await result
    expect(latest?.comments.map((entry) => entry.body)).toEqual(['On #8'])
    await render(f)
    expect(latest?.comments).toEqual([])
  })

  it('sends comments written after a head change at the new head', async () => {
    const f = fake()
    await render(f)
    comment(3, 'Old head')
    await render(f, { headSha: MOVED })
    comment(1, 'New head')
    act(() => void latest?.submit('COMMENT'))
    expect(f.sent.map((entry) => entry.input)).toEqual([
      {
        ...REF,
        headSha: MOVED,
        event: 'COMMENT',
        body: '',
        comments: [{ path: 'a.ts', side: 'right', line: 1, body: 'New head' }]
      }
    ])
  })

  it('keeps everything and says why when the review could not be handed to main', async () => {
    const f = fake()
    f.send = async () => {
      throw new Error('Error invoking remote method: TypeError: Invalid review')
    }
    await render(f)
    comment(3, 'Kept')
    let result: unknown
    await act(async () => {
      result = await latest?.submit('COMMENT')
    })
    expect(result).toMatchObject({ ok: false })
    expect(latest?.comments.map((entry) => entry.body)).toEqual(['Kept'])
    expect(latest?.error).not.toBeNull()
  })
})

function thread(id: string): PullRequestReviewThread {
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
    commentCount: 1
  }
}

function threadsAnswer(threads: PullRequestReviewThread[]): PullRequestReviewThreadsResponse {
  return {
    ok: true,
    threads: { ...REF, threads, truncated: false },
    fetchedAt: '2026-10-22T00:00:00Z'
  }
}

describe('usePullRequestReview with the conversations of the pull request', () => {
  let threadsLatest: PullRequestReviewThreadsView | undefined

  /** The review beside the real conversations hook, as the Code tab wires them. */
  async function renderBoth(options: {
    threadsStore: ReturnType<typeof createPullRequestReviewThreadsStore>
    send: (input: PullRequestSubmitReviewInput) => Promise<PullRequestSubmitReviewResponse>
  }): Promise<void> {
    const store = createPullRequestReviewStore()
    const detailStore = { getState: () => ({ reread: async () => undefined }) }
    function Both(): null {
      const threads = usePullRequestReviewThreads(REF, { store: options.threadsStore })
      const review = usePullRequestReview(REF, {
        headSha: HEAD,
        threads,
        store,
        send: options.send,
        threadsStore: options.threadsStore,
        detailStore
      })
      useEffect(() => {
        latest = review
        threadsLatest = threads
      })
      return null
    }
    await act(async () => root.render(<Both />))
  }

  it('shows the conversations read after the review, not an older refresh landing later', async () => {
    const reads: Array<(response: PullRequestReviewThreadsResponse) => void> = []
    const threadsStore = createPullRequestReviewThreadsStore(() => ({
      getPullRequestReviewThreads: () => new Promise((resolve) => reads.push(resolve))
    }))
    await renderBoth({ threadsStore, send: async () => ({ ok: true, state: 'COMMENTED' }) })
    await act(async () => reads[0]!(threadsAnswer([thread('T1')])))
    // A refresh that started before the review.
    act(() => void threadsStore.getState().refresh(REF))
    comment(3, 'New')
    await act(async () => {
      await latest?.submit('COMMENT')
    })
    expect(reads).toHaveLength(3)
    await act(async () => reads[2]!(threadsAnswer([thread('T1'), thread('T2')])))
    await act(async () => reads[1]!(threadsAnswer([thread('T1')])))
    expect(threadsLatest?.threads.map((entry) => entry.id)).toEqual(['T1', 'T2'])
    expect(latest?.comments).toEqual([])
  })

  it('turns the conversations and the review read-only together when the token cannot write', async () => {
    const sent: PullRequestSubmitReviewInput[] = []
    const threadsStore = createPullRequestReviewThreadsStore(() => ({
      getPullRequestReviewThreads: async () => threadsAnswer([thread('T1')])
    }))
    await renderBoth({
      threadsStore,
      send: async (input) => {
        sent.push(input)
        return {
          ok: false,
          error: { kind: 'forbidden', message: 'GitHub did not let this token.' }
        }
      }
    })
    act(() => latest?.setBody('LGTM?'))
    await act(async () => {
      await latest?.submit('APPROVE')
    })
    expect(threadsLatest?.readOnlyReason).toBe(REVIEW_THREADS_READ_ONLY_MESSAGE)
    expect(latest?.commentDisabledReason).toBe(REVIEW_THREADS_READ_ONLY_MESSAGE)
    expect(latest?.body).toBe('LGTM?')
    await act(async () => {
      await latest?.submit('COMMENT')
    })
    expect(sent).toHaveLength(1)
    await expect(threadsLatest?.reply('T1', 'x')).resolves.toEqual({
      ok: false,
      message: REVIEW_THREADS_READ_ONLY_MESSAGE
    })
  })

  it('keeps the draft in memory: nothing is saved, and the bridge is only asked to send', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const calls: string[] = []
    vi.stubGlobal(
      'desktopBridge',
      new Proxy(
        {},
        {
          get: (_target, name) => () => {
            calls.push(String(name))
            return Promise.resolve({ ok: true, state: 'COMMENTED' })
          }
        }
      )
    )
    const store = createPullRequestReviewStore()
    const reread = { getState: () => ({ reread: async () => undefined }) }
    function WindowBridge(): null {
      const review = usePullRequestReview(REF, {
        headSha: HEAD,
        threads: { readOnlyReason: null, markReadOnly: () => undefined },
        store,
        threadsStore: reread,
        detailStore: reread
      })
      useEffect(() => {
        latest = review
      })
      return null
    }
    await act(async () => root.render(<WindowBridge />))
    comment(3, 'Draft')
    act(() => latest?.setText(REVIEW_COMPOSER_BOX, 'Typing'))
    act(() => latest?.setBody('Summary draft'))
    expect(calls).toEqual([])
    await act(async () => {
      await latest?.submit('COMMENT')
    })
    expect(calls).toEqual(['submitPullRequestReview'])
    expect(setItem).not.toHaveBeenCalled()
  })
})
