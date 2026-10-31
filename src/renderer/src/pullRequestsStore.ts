/**
 * The pull request list as the page shows it: the last answer read (kept
 * while a new question about the same workspace is in flight, so changing a
 * filter never blanks the page), the question that answer belongs to, and
 * the error of the last read when it failed. A question about another
 * workspace drops the last answer and error at once: a switch never shows the
 * previous repository. `load` goes through the main process's 30 s cache;
 * `refresh` bypasses it. Answers to a question the page has since moved on
 * from are dropped.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type {
  DesktopBridge,
  PullRequestListError,
  PullRequestListInput,
  PullRequestListResponse,
  PullRequestListResult
} from '@shared/contracts'
import { ipcErrorMessage } from './projectsStore'

type PullRequestsBridge = Pick<
  DesktopBridge,
  'listPullRequests' | 'refreshPullRequests' | 'openPullRequestUrl'
>

export interface PullRequestsState {
  /** The question the page is asking now. */
  readonly key: string | null
  /** The last answer read, possibly for an earlier question. */
  readonly result: PullRequestListResult | null
  /** The question `result` answers. */
  readonly resultKey: string | null
  /** Why the last read failed; cleared by the next answer. */
  readonly error: PullRequestListError | null
  /** A foreground read for `key` is in flight. */
  readonly loading: boolean
  /** An explicit refresh is in flight. */
  readonly refreshing: boolean
  /** Reads the list (`background` reads show no loading state). */
  load: (question: PullRequestListQuestion) => Promise<void>
  /** Reads the list again, bypassing the cache. */
  refresh: (question: PullRequestListQuestion) => Promise<void>
  /** Opens a pull request on github.com in the default browser. */
  openUrl: (url: string) => Promise<void>
}

/**
 * A list question as the page asks it: the input main reads, plus the
 * workspace the page believes is active. Main answers for its own active
 * workspace, so the id never crosses IPC; it keys answers to their workspace.
 */
export type PullRequestListQuestion = PullRequestListInput & { readonly workspaceId: string }

const DESKTOP_ONLY = 'Pull requests are only available in the desktop app.'

/** What makes two reads the same question; `background` only changes how it is asked. */
export function pullRequestListKey(input: PullRequestListQuestion): string {
  return JSON.stringify({
    workspaceId: input.workspaceId,
    state: input.state,
    involvement: input.involvement ?? 'all',
    filters: input.filters ?? {},
    query: input.query ?? ''
  })
}

export function createPullRequestsStore(
  readBridge: () => Partial<PullRequestsBridge> | undefined
): UseBoundStore<StoreApi<PullRequestsState>> {
  let sequence = 0
  // The workspace `result` and `error` are about.
  let shownWorkspaceId: string | null = null

  return create<PullRequestsState>()((set, get) => {
    const read = async (
      question: PullRequestListQuestion,
      call: (
        bridge: Partial<PullRequestsBridge>,
        input: PullRequestListInput
      ) => Promise<PullRequestListResponse> | undefined,
      mode: 'load' | 'background' | 'refresh'
    ): Promise<void> => {
      const { workspaceId, ...input } = question
      const key = pullRequestListKey(question)
      const ticket = ++sequence
      const switched = shownWorkspaceId !== workspaceId
      shownWorkspaceId = workspaceId
      set({
        key,
        ...(switched ? { result: null, resultKey: null, error: null } : {}),
        ...(mode === 'load' ? { loading: true } : {}),
        ...(mode === 'refresh' ? { refreshing: true } : {})
      })
      let response: PullRequestListResponse
      try {
        const bridge = readBridge()
        const pending = bridge ? call(bridge, input) : undefined
        response = pending
          ? await pending
          : { ok: false, error: { kind: 'failed', message: DESKTOP_ONLY } }
      } catch (cause) {
        console.error('Could not load pull requests.', cause)
        response = { ok: false, error: { kind: 'failed', message: ipcErrorMessage(cause) } }
      }
      // A later question owns the page now; this answer is for one it left.
      if (ticket !== sequence || get().key !== key) {
        if (mode === 'refresh') set({ refreshing: false })
        return
      }
      set({
        loading: false,
        refreshing: false,
        ...(response.ok
          ? { result: response.result, resultKey: key, error: null }
          : { error: response.error })
      })
    }

    return {
      key: null,
      result: null,
      resultKey: null,
      error: null,
      loading: false,
      refreshing: false,
      load: (question) =>
        read(
          question,
          (bridge, input) => bridge.listPullRequests?.(input),
          question.background === true ? 'background' : 'load'
        ),
      refresh: (question) =>
        read(question, (bridge, input) => bridge.refreshPullRequests?.(input), 'refresh'),
      openUrl: async (url) => {
        const open = readBridge()?.openPullRequestUrl
        if (!open) throw new Error(DESKTOP_ONLY)
        await open(url)
      }
    }
  })
}

function readWindowBridge(): Partial<PullRequestsBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export const usePullRequestsStore = createPullRequestsStore(readWindowBridge)
