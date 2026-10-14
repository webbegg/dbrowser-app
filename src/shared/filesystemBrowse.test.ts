// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// Ported from the upstream filesystem browse tests. Environment read-access and
// connection-phase cases are left out with the multi-environment model.
import { describe, expect, it } from 'vitest'

import {
  createBrowseNavigationCoordinator,
  filterFilesystemBrowseEntries,
  getFilesystemBrowsePath
} from './filesystemBrowse'

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('filesystem browse model', () => {
  it('derives the browse target and navigation state', () => {
    expect(getFilesystemBrowsePath('~/projects/t3')).toEqual({
      isBrowsing: true,
      directoryPath: '~/projects/',
      filterQuery: 't3',
      parentPath: '~/',
      canBrowseUp: true
    })
    expect(getFilesystemBrowsePath('C:\\Users\\test', 'MacIntel').isBrowsing).toBe(false)
    expect(getFilesystemBrowsePath('~/projects/', '', false).isBrowsing).toBe(false)
  })

  it('filters names, hidden directories, and exact matches consistently', () => {
    const entries = [
      { name: '.config', fullPath: '/Users/test/.config' },
      { name: 'Code', fullPath: '/Users/test/Code' },
      { name: 'codething', fullPath: '/Users/test/codething' }
    ]
    expect(filterFilesystemBrowseEntries(entries, 'co')).toEqual({
      visibleEntries: entries.slice(1, 3),
      exactEntry: null,
      matchPositions: new Map([
        ['/Users/test/Code', [0, 1]],
        ['/Users/test/codething', [0, 1]]
      ])
    })
    expect(filterFilesystemBrowseEntries(entries, '')).toEqual({
      visibleEntries: entries.slice(1),
      exactEntry: null,
      matchPositions: new Map()
    })
    expect(filterFilesystemBrowseEntries(entries, '.').visibleEntries).toEqual(entries.slice(0, 1))
    expect(filterFilesystemBrowseEntries(entries, 'Code').exactEntry).toEqual(entries[1])
  })

  it('ranks the listed folders fuzzily by name, best match first', () => {
    const entries = [
      { name: 'dashboard-app', fullPath: '/p/dashboard-app' },
      { name: 'notes', fullPath: '/p/notes' },
      { name: 'dbrowser-app', fullPath: '/p/dbrowser-app' },
      { name: '.dbapp', fullPath: '/p/.dbapp' }
    ]
    const { visibleEntries, matchPositions } = filterFilesystemBrowseEntries(entries, 'dbapp')
    expect(visibleEntries.map((entry) => entry.name)).toEqual(['dbrowser-app', 'dashboard-app'])
    expect(matchPositions.get('/p/dbrowser-app')).toEqual([0, 1, 9, 10, 11])
    expect(
      filterFilesystemBrowseEntries(entries, '.db').visibleEntries.map((entry) => entry.name)
    ).toEqual(['.dbapp'])
  })
})

describe('browse navigation', () => {
  it('only commits the latest valid navigation', async () => {
    const navigation = createBrowseNavigationCoordinator()
    const first = deferred()
    const second = deferred()
    const commits: string[] = []
    const commit = (name: string) => () => commits.push(name)
    const firstRun = navigation.run(() => first.promise, commit('first'))
    const secondRun = navigation.run(() => second.promise, commit('second'))

    second.resolve()
    await expect(secondRun).resolves.toBe(true)
    first.resolve()
    await expect(firstRun).resolves.toBe(false)

    const invalidated = deferred()
    const invalidatedRun = navigation.run(() => invalidated.promise, commit('stale'))
    navigation.invalidate()
    invalidated.resolve()

    await expect(invalidatedRun).resolves.toBe(false)
    expect(commits).toEqual(['second'])
  })
})
