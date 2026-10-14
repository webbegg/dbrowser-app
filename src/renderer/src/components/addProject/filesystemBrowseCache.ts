/**
 * Directory listings for the add-project folder browser, cached per palette
 * session and keyed by the listed directory (plus the relative-path base).
 * Like the upstream query atoms, a listing is fetched when the directory part
 * of the typed path changes; typing the leaf only filters the cached list.
 * `load` never rejects: a failure (such as a folder that does not exist yet)
 * is stored as an entry, and the browser treats it as "no listing".
 *
 * A tiny external store, so components read it with `useSyncExternalStore`.
 */
import { useEffect, useSyncExternalStore } from 'react'

import type { FilesystemBrowseInput, FilesystemBrowseResult } from '@shared/contracts'
import { ipcErrorMessage } from '@renderer/projectsStore'

export type FilesystemBrowseCacheEntry =
  | { readonly status: 'success'; readonly result: FilesystemBrowseResult }
  | { readonly status: 'error'; readonly error: string }

export interface FilesystemBrowseCache {
  read(input: FilesystemBrowseInput): FilesystemBrowseCacheEntry | undefined
  load(input: FilesystemBrowseInput): Promise<void>
  subscribe(listener: () => void): () => void
  getVersion(): number
}

function cacheKey(input: FilesystemBrowseInput): string {
  return JSON.stringify([input.partialPath, input.cwd ?? null])
}

export function createFilesystemBrowseCache(
  browse: (input: FilesystemBrowseInput) => Promise<FilesystemBrowseResult>
): FilesystemBrowseCache {
  const entries = new Map<string, FilesystemBrowseCacheEntry>()
  const inflight = new Map<string, Promise<void>>()
  const listeners = new Set<() => void>()
  let version = 0

  const store = (key: string, entry: FilesystemBrowseCacheEntry): void => {
    entries.set(key, entry)
    version += 1
    for (const listener of listeners) listener()
  }

  return {
    read: (input) => entries.get(cacheKey(input)),
    load: (input) => {
      const key = cacheKey(input)
      if (entries.has(key)) return Promise.resolve()
      const pending = inflight.get(key)
      if (pending) return pending
      const request = browse(input)
        .then(
          (result) => store(key, { status: 'success', result }),
          (cause: unknown) => store(key, { status: 'error', error: ipcErrorMessage(cause) })
        )
        .finally(() => {
          inflight.delete(key)
        })
      inflight.set(key, request)
      return request
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getVersion: () => version
  }
}

/** Reads (and fetches when missing) the listing for `input`; `null` reads nothing. */
export function useFilesystemBrowse(
  cache: FilesystemBrowseCache,
  input: FilesystemBrowseInput | null
): {
  readonly result: FilesystemBrowseResult | null
  readonly error: string | null
  readonly isPending: boolean
} {
  useSyncExternalStore(cache.subscribe, cache.getVersion)
  const entry = input ? cache.read(input) : undefined
  const partialPath = input?.partialPath ?? null
  const cwd = input?.cwd

  useEffect(() => {
    if (partialPath === null) return
    void cache.load(cwd === undefined ? { partialPath } : { partialPath, cwd })
  }, [cache, partialPath, cwd])

  return {
    result: entry?.status === 'success' ? entry.result : null,
    error: entry?.status === 'error' ? entry.error : null,
    isPending: input !== null && entry === undefined
  }
}
