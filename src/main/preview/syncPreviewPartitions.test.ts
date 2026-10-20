import { describe, expect, it, vi } from 'vitest'

import { syncPreviewPartitions } from './syncPreviewPartitions'
import { createPreviewPartitions, previewPartitionFor } from './webviewSecurity'

type Projects = ReadonlyArray<{ readonly id: string }>

function setup(): {
  partitions: ReturnType<typeof createPreviewPartitions>
  push: (projects: Projects) => void
  resolveList: (projects: Projects) => void
  rejectList: (cause: unknown) => void
  warn: ReturnType<typeof vi.fn>
  unsubscribe: () => void
  unsubscribed: () => boolean
} {
  const partitions = createPreviewPartitions()
  let listener: ((projects: Projects) => void) | null = null
  let removed = false
  let resolveList: (projects: Projects) => void = () => {}
  let rejectList: (cause: unknown) => void = () => {}
  const warn = vi.fn()
  const unsubscribe = syncPreviewPartitions({
    list: () =>
      new Promise<Projects>((resolve, reject) => {
        resolveList = resolve
        rejectList = reject
      }),
    subscribe: (next) => {
      listener = next
      return () => {
        removed = true
      }
    },
    partitions,
    warn
  })
  return {
    partitions,
    push: (projects) => listener?.(projects),
    resolveList: (projects) => resolveList(projects),
    rejectList: (cause) => rejectList(cause),
    warn,
    unsubscribe,
    unsubscribed: () => removed
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('syncPreviewPartitions', () => {
  it('fills the partitions from the initial read', async () => {
    const { partitions, resolveList } = setup()
    resolveList([{ id: 'a' }])
    await flush()
    expect(partitions.has(previewPartitionFor('a'))).toBe(true)
  })

  it('keeps a push that landed before the initial read resolved', async () => {
    const { partitions, push, resolveList } = setup()
    push([{ id: 'b' }])
    resolveList([{ id: 'a' }])
    await flush()
    expect(partitions.has(previewPartitionFor('b'))).toBe(true)
    expect(partitions.has(previewPartitionFor('a'))).toBe(false)
  })

  it('applies pushes after the initial read', async () => {
    const { partitions, push, resolveList } = setup()
    resolveList([{ id: 'a' }])
    await flush()
    push([{ id: 'a' }, { id: 'c' }])
    expect(partitions.has(previewPartitionFor('c'))).toBe(true)
    push([{ id: 'c' }])
    expect(partitions.has(previewPartitionFor('a'))).toBe(false)
  })

  it('warns when the initial read fails, and later pushes still apply', async () => {
    const { partitions, push, rejectList, warn } = setup()
    const cause = new Error('disk')
    rejectList(cause)
    await flush()
    expect(warn).toHaveBeenCalledWith('Could not read the projects.', cause)
    push([{ id: 'a' }])
    expect(partitions.has(previewPartitionFor('a'))).toBe(true)
  })

  it('returns the subscription teardown', () => {
    const { unsubscribe, unsubscribed } = setup()
    unsubscribe()
    expect(unsubscribed()).toBe(true)
  })
})
