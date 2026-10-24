// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  PullRequestFileViewed,
  PullRequestSetFilesViewedInput,
  PullRequestSetFilesViewedResponse,
  PullRequestViewedFilesInput,
  PullRequestViewedFilesResponse
} from '@shared/contracts'

const toast = vi.hoisted(() => ({ add: vi.fn() }))
vi.mock('../ui/toast', () => ({ toastManager: toast }))

const { createPullRequestViewedStore, usePullRequestFilesViewed, VIEWED_READ_ONLY_REASON } =
  await import('./usePullRequestFilesViewed')
type View = ReturnType<typeof usePullRequestFilesViewed>

const REF = { projectId: 'p1', repository: 'owner/repo', number: 7 }
const HEAD = 'a'.repeat(40)
const PATHS = ['a.ts', 'b.ts', 'c.ts']

function answer(files: PullRequestFileViewed[], headSha = HEAD): PullRequestViewedFilesResponse {
  return {
    ok: true,
    viewed: { ...REF, nodeId: 'PR_1', headSha, files, truncated: false },
    fetchedAt: '2026-10-21T10:00:00Z'
  }
}

interface Write {
  readonly input: PullRequestSetFilesViewedInput
  resolve(response: PullRequestSetFilesViewedResponse): void
}

function bridge(initial: PullRequestFileViewed[]): {
  reads: PullRequestViewedFilesInput[]
  writes: Write[]
  marks: PullRequestFileViewed[]
  api: {
    getPullRequestViewedFiles: (
      input: PullRequestViewedFilesInput
    ) => Promise<PullRequestViewedFilesResponse>
    setPullRequestFilesViewed: (
      input: PullRequestSetFilesViewedInput
    ) => Promise<PullRequestSetFilesViewedResponse>
  }
} {
  const state = {
    reads: [] as PullRequestViewedFilesInput[],
    writes: [] as Write[],
    marks: initial
  }
  return {
    ...state,
    get marks() {
      return state.marks
    },
    set marks(next) {
      state.marks = next
    },
    api: {
      getPullRequestViewedFiles: async (input) => {
        state.reads.push(input)
        return answer(state.marks)
      },
      setPullRequestFilesViewed: (input) =>
        new Promise((resolve) => state.writes.push({ input, resolve }))
    }
  }
}

let root: Root
let container: HTMLDivElement
let latest: View | undefined

interface HarnessProps {
  readOnly?: boolean
  headSha?: string | null
  pullRequest?: typeof REF
}

function Harness(
  props: HarnessProps & {
    store: ReturnType<typeof createPullRequestViewedStore>
    send: ReturnType<typeof bridge>['api']['setPullRequestFilesViewed']
  }
): null {
  const view = usePullRequestFilesViewed({
    ref: props.pullRequest ?? REF,
    headSha: props.headSha === undefined ? HEAD : props.headSha,
    paths: PATHS,
    readOnly: props.readOnly ?? false,
    store: props.store,
    send: props.send
  })
  useEffect(() => {
    latest = view
  })
  return null
}

// One store per host, so rendering again with new props keeps what was read.
const stores = new WeakMap<
  ReturnType<typeof bridge>,
  ReturnType<typeof createPullRequestViewedStore>
>()

async function mount(host: ReturnType<typeof bridge>, props: HarnessProps = {}): Promise<void> {
  const store = stores.get(host) ?? createPullRequestViewedStore(() => host.api)
  stores.set(host, store)
  await act(async () =>
    root.render(<Harness store={store} send={host.api.setPullRequestFilesViewed} {...props} />)
  )
}

const view = (): View => {
  if (!latest) throw new Error('not rendered')
  return latest
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  latest = undefined
  toast.add.mockClear()
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('usePullRequestFilesViewed', () => {
  it('follows GitHub’s marks, counts the files on screen, and reads a moved file as stale', async () => {
    const host = bridge([
      { path: 'a.ts', state: 'viewed' },
      { path: 'c.ts', state: 'dismissed' },
      { path: 'elsewhere.ts', state: 'viewed' }
    ])
    await mount(host)
    expect(host.reads).toEqual([REF])
    expect(view().isViewed('a.ts')).toBe(true)
    expect(view().isViewed('c.ts')).toBe(false)
    expect(view().isStale('c.ts')).toBe(true)
    expect(view().viewedCount).toBe(1)
    expect(view().disabledReason).toBeNull()
  })

  it('shows a press at once, sends a burst as one request per direction at the head on screen, then reads again', async () => {
    const host = bridge([{ path: 'c.ts', state: 'viewed' }])
    await mount(host)
    await act(async () => {
      view().setViewed('a.ts', true)
      view().setViewed('b.ts', true)
      view().setViewed('c.ts', false)
    })
    expect(view().isViewed('a.ts')).toBe(true)
    expect(view().isViewed('c.ts')).toBe(false)
    expect(view().viewedCount).toBe(2)
    expect(host.writes).toHaveLength(0)

    await act(async () => vi.advanceTimersByTimeAsync(400))
    expect(host.writes.map((write) => write.input)).toEqual([
      { ...REF, paths: ['a.ts', 'b.ts'], viewed: true, headSha: HEAD },
      { ...REF, paths: ['c.ts'], viewed: false, headSha: HEAD }
    ])

    host.marks = [
      { path: 'a.ts', state: 'viewed' },
      { path: 'b.ts', state: 'viewed' }
    ]
    await act(async () => {
      for (const write of host.writes) write.resolve({ ok: true })
    })
    expect(host.reads.at(-1)).toEqual({ ...REF, refresh: true })
    expect(view().viewedCount).toBe(2)
    expect(view().isViewed('c.ts')).toBe(false)
    expect(toast.add).not.toHaveBeenCalled()
  })

  it('takes a failed press back and says why', async () => {
    const host = bridge([])
    await mount(host)
    await act(async () => view().setViewed('a.ts', true))
    await act(async () => vi.advanceTimersByTimeAsync(400))
    await act(async () =>
      host.writes[0]!.resolve({ ok: false, error: { kind: 'network', message: 'Offline.' } })
    )
    expect(view().isViewed('a.ts')).toBe(false)
    expect(toast.add).toHaveBeenCalledWith({
      type: 'error',
      title: 'Could not update viewed files',
      description: 'Offline.'
    })
  })

  it('reads the marks again after a failed write, so a part GitHub took shows as taken', async () => {
    const host = bridge([])
    await mount(host)
    await act(async () => {
      for (const path of PATHS) view().setViewed(path, true)
    })
    await act(async () => vi.advanceTimersByTimeAsync(400))
    const reads = host.reads.length
    // The first part of the request reached GitHub before the rest failed.
    host.marks = [
      { path: 'a.ts', state: 'viewed' },
      { path: 'b.ts', state: 'viewed' }
    ]
    await act(async () =>
      host.writes[0]!.resolve({ ok: false, error: { kind: 'network', message: 'Offline.' } })
    )
    expect(host.reads.slice(reads)).toEqual([{ ...REF, refresh: true }])
    expect(view().isViewed('a.ts')).toBe(true)
    expect(view().isViewed('b.ts')).toBe(true)
    expect(view().isViewed('c.ts')).toBe(false)
    expect(view().viewedCount).toBe(2)
  })

  it('takes a press back when the pull request moved, and reads the marks again', async () => {
    const host = bridge([])
    await mount(host)
    await act(async () => view().setViewed('a.ts', true))
    await act(async () => vi.advanceTimersByTimeAsync(400))
    const reads = host.reads.length
    await act(async () =>
      host.writes[0]!.resolve({
        ok: false,
        error: {
          kind: 'stale',
          message: 'This pull request changed since its changes were loaded.'
        }
      })
    )
    expect(view().isViewed('a.ts')).toBe(false)
    expect(host.reads.length).toBe(reads + 1)
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'This pull request changed since its changes were loaded.'
      })
    )
  })

  it('turns read-only once GitHub refuses the token, with GitHub’s reason', async () => {
    const host = bridge([])
    await mount(host)
    await act(async () => view().setViewed('a.ts', true))
    await act(async () => vi.advanceTimersByTimeAsync(400))
    await act(async () =>
      host.writes[0]!.resolve({
        ok: false,
        error: { kind: 'forbidden', message: 'This token cannot mark files.' }
      })
    )
    expect(view().isViewed('a.ts')).toBe(false)
    expect(view().disabledReason).toBe('This token cannot mark files.')
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Cannot mark files as viewed',
        description: 'This token cannot mark files.'
      })
    )
    // Presses go nowhere from then on.
    await act(async () => view().setViewed('b.ts', true))
    await act(async () => vi.advanceTimersByTimeAsync(400))
    expect(host.writes).toHaveLength(1)
    expect(view().isViewed('b.ts')).toBe(false)
  })

  it('is disabled for read-only access or a diff without a head, and sends nothing', async () => {
    const readOnly = bridge([])
    await mount(readOnly, { readOnly: true })
    expect(view().disabledReason).toBe(VIEWED_READ_ONLY_REASON)
    await act(async () => view().setViewed('a.ts', true))
    await act(async () => vi.advanceTimersByTimeAsync(400))
    expect(readOnly.writes).toHaveLength(0)
    expect(view().isViewed('a.ts')).toBe(false)

    await act(async () => root.unmount())
    root = createRoot(container)
    const headless = bridge([])
    await mount(headless, { headSha: null })
    expect(view().disabledReason).toMatch(/commit/)
  })

  it('reads the marks again when the diff on screen is at another head than they were read at', async () => {
    const host = bridge([])
    host.api.getPullRequestViewedFiles = async (input) => {
      host.reads.push(input)
      return answer([], host.reads.length === 1 ? 'c'.repeat(40) : HEAD)
    }
    await mount(host)
    await act(async () => vi.advanceTimersByTimeAsync(0))
    expect(host.reads).toEqual([REF, { ...REF, refresh: true }])
  })
})

describe('usePullRequestFilesViewed batching and leaving', () => {
  async function unmount(): Promise<void> {
    await act(async () => root.unmount())
    root = createRoot(container)
  }

  it('sends nothing before 400 ms and the net result of a burst once it passes', async () => {
    const host = bridge([])
    await mount(host)
    await act(async () => view().setViewed('a.ts', true))
    await act(async () => vi.advanceTimersByTimeAsync(100))
    await act(async () => view().setViewed('a.ts', false))
    await act(async () => vi.advanceTimersByTimeAsync(100))
    await act(async () => view().setViewed('a.ts', true))
    await act(async () => vi.advanceTimersByTimeAsync(399))
    expect(host.writes).toHaveLength(0)
    await act(async () => vi.advanceTimersByTimeAsync(1))
    expect(host.writes.map((write) => write.input)).toEqual([
      { ...REF, paths: ['a.ts'], viewed: true, headSha: HEAD }
    ])
  })

  it('waits 400 ms from the last press, so presses 300 ms apart travel together', async () => {
    const host = bridge([])
    await mount(host)
    await act(async () => view().setViewed('a.ts', true))
    await act(async () => vi.advanceTimersByTimeAsync(300))
    await act(async () => view().setViewed('b.ts', true))
    await act(async () => vi.advanceTimersByTimeAsync(399))
    expect(host.writes).toHaveLength(0)
    await act(async () => vi.advanceTimersByTimeAsync(1))
    expect(host.writes.map((write) => write.input.paths)).toEqual([['a.ts', 'b.ts']])
  })

  it('takes back only the presses a failed request still answers for', async () => {
    const host = bridge([])
    await mount(host)
    await act(async () => {
      view().setViewed('a.ts', true)
      view().setViewed('b.ts', true)
    })
    await act(async () => vi.advanceTimersByTimeAsync(400))
    await act(async () => view().setViewed('c.ts', true))
    await act(async () => vi.advanceTimersByTimeAsync(400))
    await act(async () => view().setViewed('b.ts', false))
    expect(host.writes).toHaveLength(2)
    await act(async () =>
      host.writes[0]!.resolve({ ok: false, error: { kind: 'failed', message: 'x' } })
    )
    expect(view().isViewed('a.ts')).toBe(false)
    expect(view().isViewed('b.ts')).toBe(false)
    expect(view().isViewed('c.ts')).toBe(true)
    await act(async () => vi.advanceTimersByTimeAsync(400))
    expect(host.writes.at(-1)!.input).toMatchObject({ paths: ['b.ts'], viewed: false })
  })

  it('sends a press made before switching pull requests to the old one only', async () => {
    const host = bridge([])
    await mount(host)
    await act(async () => view().setViewed('a.ts', true))
    await mount(host, { pullRequest: { ...REF, number: 8 }, headSha: 'b'.repeat(40) })
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(host.writes.map((write) => write.input)).toEqual([
      { ...REF, paths: ['a.ts'], viewed: true, headSha: HEAD }
    ])
    expect(view().isViewed('a.ts')).toBe(false)
  })

  it('sends a press made just before leaving', async () => {
    const host = bridge([])
    await mount(host)
    await act(async () => view().setViewed('a.ts', true))
    await unmount()
    expect(host.writes.map((write) => write.input)).toEqual([
      { ...REF, paths: ['a.ts'], viewed: true, headSha: HEAD }
    ])
  })

  it('sends a press made just before leaving when the head arrived after the tab opened', async () => {
    const host = bridge([])
    await mount(host, { headSha: null })
    await mount(host)
    await act(async () => view().setViewed('a.ts', true))
    await unmount()
    expect(host.writes.map((write) => write.input)).toEqual([
      { ...REF, paths: ['a.ts'], viewed: true, headSha: HEAD }
    ])
  })

  it('sends a press made just before leaving at the head on screen, not the head at opening', async () => {
    const host = bridge([])
    await mount(host)
    await mount(host, { headSha: 'c'.repeat(40) })
    await act(async () => view().setViewed('a.ts', true))
    await unmount()
    expect(host.writes.map((write) => write.input.headSha)).toEqual(['c'.repeat(40)])
  })
})
