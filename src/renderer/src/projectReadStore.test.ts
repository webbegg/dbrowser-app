import { describe, expect, it, vi } from 'vitest'

import { createProjectReadStore, selectProjectRead } from './projectReadStore'

/** A read the test answers by hand, recording when each one started and with what. */
function manualReads(): {
  readonly read: (projectId: string, options: { readonly force: boolean }) => Promise<string>
  readonly started: { readonly projectId: string; readonly force: boolean }[]
  answer: (index: number, value: string) => void
} {
  const started: { projectId: string; force: boolean }[] = []
  const answers: ((value: string) => void)[] = []
  return {
    started,
    read: (projectId, { force }) => {
      started.push({ projectId, force })
      return new Promise<string>((resolve) => answers.push(resolve))
    },
    answer: (index, value) => answers[index]?.(value)
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('createProjectReadStore', () => {
  it('answers a refresh asked during a read with a read that starts after the ask', async () => {
    const reads = manualReads()
    const store = createProjectReadStore(reads.read)
    const first = store.getState().refresh('web')
    // The project changed after the first read started (an agent edit, a merge).
    const second = store.getState().refresh('web')
    let secondSettled = false
    void second.then(() => (secondSettled = true))

    reads.answer(0, 'before')
    await first
    await flush()
    expect(secondSettled).toBe(false)
    expect(reads.started).toHaveLength(2)
    expect(selectProjectRead(store.getState(), 'web').response).toBe('before')

    reads.answer(1, 'after')
    await second
    expect(selectProjectRead(store.getState(), 'web').response).toBe('after')
  })

  it('never answers a forced refresh with a read that started earlier, and keeps it forced', async () => {
    const reads = manualReads()
    const store = createProjectReadStore(reads.read)
    void store.getState().refresh('web')
    const forced = store.getState().refresh('web', { force: true })
    reads.answer(0, 'cached')
    await flush()
    expect(reads.started).toEqual([
      { projectId: 'web', force: false },
      { projectId: 'web', force: true }
    ])
    reads.answer(1, 'fresh')
    await forced
    expect(selectProjectRead(store.getState(), 'web').response).toBe('fresh')
  })

  it('folds every refresh asked during one read into a single next read, forced if any was', async () => {
    const reads = manualReads()
    const store = createProjectReadStore(reads.read)
    void store.getState().refresh('web')
    const asks = [
      store.getState().refresh('web'),
      store.getState().refresh('web', { force: true }),
      store.getState().refresh('web')
    ]
    reads.answer(0, 'one')
    await flush()
    reads.answer(1, 'two')
    await Promise.all(asks)
    expect(reads.started).toEqual([
      { projectId: 'web', force: false },
      { projectId: 'web', force: true }
    ])
  })

  it('never overlaps reads of one project, but reads projects independently', async () => {
    const reads = manualReads()
    const store = createProjectReadStore(reads.read)
    void store.getState().refresh('web')
    void store.getState().refresh('web')
    void store.getState().refresh('api')
    expect(reads.started.map((read) => read.projectId)).toEqual(['web', 'api'])
  })

  it('drops a forgotten project: its queued read never starts and no answer brings it back', async () => {
    const reads = manualReads()
    const store = createProjectReadStore(reads.read)
    const first = store.getState().refresh('web')
    const queued = store.getState().refresh('web')
    store.getState().forgetProject('web')

    reads.answer(0, 'old')
    await first
    await queued
    await flush()

    expect(reads.started).toHaveLength(1)
    expect('web' in store.getState().byProjectId).toBe(false)
  })

  it('stores nothing from a read that was in flight when its project was forgotten', async () => {
    const reads = manualReads()
    const store = createProjectReadStore(reads.read)
    const first = store.getState().refresh('web')
    store.getState().forgetProject('web')
    const after = store.getState().refresh('web')

    reads.answer(0, 'old')
    await first
    expect(selectProjectRead(store.getState(), 'web').response).toBeNull()
    reads.answer(1, 'new')
    await after
    expect(selectProjectRead(store.getState(), 'web').response).toBe('new')
  })

  it('keeps the previous answer while the next read is in flight', async () => {
    const read = vi.fn<(projectId: string) => Promise<string>>(async () => 'first')
    const store = createProjectReadStore(read)
    await store.getState().refresh('web')
    read.mockImplementationOnce(() => new Promise<string>(() => undefined))
    void store.getState().refresh('web')
    expect(selectProjectRead(store.getState(), 'web')).toEqual({
      response: 'first',
      loadError: null,
      loading: true
    })
  })
})
