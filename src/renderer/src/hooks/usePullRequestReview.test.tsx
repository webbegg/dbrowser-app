// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  PullRequestSubmitReviewInput,
  PullRequestSubmitReviewResponse
} from '@shared/contracts/pullRequestReview'
import {
  REVIEW_COMPOSER_BOX,
  createPullRequestReviewStore,
  usePullRequestReview,
  type PullRequestReviewStore,
  type PullRequestReviewView
} from './usePullRequestReview'
import { REVIEW_THREADS_READ_ONLY_MESSAGE } from './usePullRequestReviewThreads'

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

  it('cannot comment before the diff’s head is known', async () => {
    const f = fake()
    await render(f, { headSha: null })
    expect(latest?.commentDisabledReason).toBe(
      'The head commit of these changes is unknown. Refresh to review them.'
    )
  })
})
