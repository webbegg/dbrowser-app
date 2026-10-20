import { describe, expect, it, vi } from 'vitest'

import type { FilesystemBrowseResult } from '@shared/contracts'
import { createFilesystemBrowseCache } from './filesystemBrowseCache'

const RESULT: FilesystemBrowseResult = {
  parentPath: '/Users/me',
  entries: [{ name: 'code', fullPath: '/Users/me/code' }]
}

describe('createFilesystemBrowseCache', () => {
  it('requests a directory once and serves it from the cache', async () => {
    const browse = vi.fn(async () => RESULT)
    const cache = createFilesystemBrowseCache(browse)

    expect(cache.read({ partialPath: '~/' })).toBeUndefined()
    await Promise.all([cache.load({ partialPath: '~/' }), cache.load({ partialPath: '~/' })])
    await cache.load({ partialPath: '~/' })

    expect(browse).toHaveBeenCalledTimes(1)
    expect(cache.read({ partialPath: '~/' })).toEqual({ status: 'success', result: RESULT })
  })

  it('keys entries by path and base directory', async () => {
    const browse = vi.fn(async () => RESULT)
    const cache = createFilesystemBrowseCache(browse)

    await cache.load({ partialPath: './' })
    await cache.load({ partialPath: './', cwd: '/repo' })

    expect(browse).toHaveBeenCalledTimes(2)
    expect(cache.read({ partialPath: './', cwd: '/other' })).toBeUndefined()
  })

  it('stores failures instead of rejecting', async () => {
    const cache = createFilesystemBrowseCache(async () => {
      throw new Error("Error invoking remote method 'x': Error: ENOENT")
    })

    await expect(cache.load({ partialPath: '~/missing/' })).resolves.toBeUndefined()
    expect(cache.read({ partialPath: '~/missing/' })).toEqual({
      status: 'error',
      error: 'ENOENT'
    })
  })

  it('notifies subscribers and bumps the version when an entry lands', async () => {
    const cache = createFilesystemBrowseCache(async () => RESULT)
    const listener = vi.fn()
    const unsubscribe = cache.subscribe(listener)
    const before = cache.getVersion()

    await cache.load({ partialPath: '~/' })
    unsubscribe()
    await cache.load({ partialPath: '/' })

    expect(listener).toHaveBeenCalledTimes(1)
    expect(cache.getVersion()).toBeGreaterThan(before)
  })
})
