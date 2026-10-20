import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { pickFolder, resolvePickFolderDefaultPath, type PickFolderDialog } from './pickFolder'

describe('resolvePickFolderDefaultPath', () => {
  it('ignores missing or malformed options', () => {
    expect(resolvePickFolderDefaultPath(undefined, '/home/me')).toBeNull()
    expect(resolvePickFolderDefaultPath(null, '/home/me')).toBeNull()
    expect(resolvePickFolderDefaultPath({ initialPath: 42 }, '/home/me')).toBeNull()
    expect(resolvePickFolderDefaultPath({ initialPath: '   ' }, '/home/me')).toBeNull()
  })

  it('expands the home directory and resolves other paths', () => {
    expect(resolvePickFolderDefaultPath({ initialPath: '~' }, '/home/me')).toBe('/home/me')
    expect(resolvePickFolderDefaultPath({ initialPath: '~/code ' }, '/home/me')).toBe(
      join('/home/me', 'code')
    )
    expect(resolvePickFolderDefaultPath({ initialPath: '/srv/app' }, '/home/me')).toBe(
      resolve('/srv/app')
    )
  })
})

describe('pickFolder', () => {
  it('opens a directory picker that can create folders', async () => {
    const showOpenDialog = vi.fn(async () => ({ canceled: false, filePaths: ['/picked'] }))
    const dialog: PickFolderDialog = { showOpenDialog }

    await expect(pickFolder({ dialog, defaultPath: '/start' })).resolves.toBe('/picked')
    expect(showOpenDialog).toHaveBeenCalledWith({
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: '/start'
    })
  })

  it('passes the owner window and omits an absent default path', async () => {
    const owner = { id: 7 }
    const showOpenDialog = vi.fn(async () => ({ canceled: false, filePaths: ['/picked'] }))

    await pickFolder({ dialog: { showOpenDialog }, owner, defaultPath: null })

    expect(showOpenDialog).toHaveBeenCalledWith(owner, {
      properties: ['openDirectory', 'createDirectory']
    })
  })

  it('returns null when the picker is cancelled or empty', async () => {
    const cancelled: PickFolderDialog = {
      showOpenDialog: async () => ({ canceled: true, filePaths: ['/ignored'] })
    }
    const empty: PickFolderDialog = {
      showOpenDialog: async () => ({ canceled: false, filePaths: [] })
    }

    await expect(pickFolder({ dialog: cancelled })).resolves.toBeNull()
    await expect(pickFolder({ dialog: empty })).resolves.toBeNull()
  })
})
