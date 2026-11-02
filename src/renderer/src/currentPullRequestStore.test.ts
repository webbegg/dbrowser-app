import { describe, expect, it, vi } from 'vitest'

import type { CurrentPullRequestResponse } from '@shared/contracts/currentPullRequest'
import {
  createCurrentPullRequestStore,
  selectProjectCurrentPullRequest
} from './currentPullRequestStore'

const ANSWER: CurrentPullRequestResponse = {
  ok: true,
  branch: 'feat/header',
  repository: 'acme/web',
  pullRequest: null,
  fetchedAt: '2026-11-02T12:00:00.000Z'
}

describe('createCurrentPullRequestStore', () => {
  it("stores main's answer per project, asking past the cache only when forced", async () => {
    const getCurrentPullRequest = vi.fn(async () => ANSWER)
    const store = createCurrentPullRequestStore(() => ({ getCurrentPullRequest }))
    await store.getState().refresh('web')
    await store.getState().refresh('web', { force: true })
    expect(getCurrentPullRequest.mock.calls).toEqual([
      [{ projectId: 'web' }],
      [{ projectId: 'web', refresh: true }]
    ])
    expect(selectProjectCurrentPullRequest(store.getState(), 'web')).toEqual({
      response: ANSWER,
      loadError: null,
      loading: false
    })
    expect(selectProjectCurrentPullRequest(store.getState(), 'other').response).toBeNull()
  })

  it('folds a read asked for while one is in flight into it', async () => {
    let resolve: (value: CurrentPullRequestResponse) => void = () => undefined
    const getCurrentPullRequest = vi.fn(
      () => new Promise<CurrentPullRequestResponse>((done) => (resolve = done))
    )
    const store = createCurrentPullRequestStore(() => ({ getCurrentPullRequest }))
    const first = store.getState().refresh('web')
    const second = store.getState().refresh('web')
    resolve(ANSWER)
    await Promise.all([first, second])
    expect(getCurrentPullRequest).toHaveBeenCalledTimes(1)
  })

  it('keeps a rejected call, or a missing bridge, as loadError', async () => {
    const store = createCurrentPullRequestStore(() => ({
      getCurrentPullRequest: async () => {
        throw new Error("Error invoking remote method 'x': Error: boom")
      }
    }))
    await store.getState().refresh('web')
    expect(selectProjectCurrentPullRequest(store.getState(), 'web')).toMatchObject({
      response: null,
      loadError: 'boom'
    })
    const bare = createCurrentPullRequestStore(() => undefined)
    await bare.getState().refresh('web')
    expect(selectProjectCurrentPullRequest(bare.getState(), 'web').loadError).toMatch(/desktop app/)
  })

  it('drops a forgotten project, and an answer that arrives after it', async () => {
    let resolve: (value: CurrentPullRequestResponse) => void = () => undefined
    const store = createCurrentPullRequestStore(() => ({
      getCurrentPullRequest: () => new Promise((done) => (resolve = done))
    }))
    const pending = store.getState().refresh('web')
    store.getState().forgetProject('web')
    resolve(ANSWER)
    await pending
    expect('web' in store.getState().byProjectId).toBe(false)
  })
})
