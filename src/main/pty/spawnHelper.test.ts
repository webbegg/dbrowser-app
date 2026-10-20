import { describe, expect, it } from 'vitest'
import {
  ensureSpawnHelperExecutable,
  spawnHelperCandidates,
  type SpawnHelperFs
} from './spawnHelper'

function fakeFs(
  existing: string[],
  failChmod = false
): { chmods: Array<[string, number]>; fs: SpawnHelperFs } {
  const chmods: Array<[string, number]> = []
  return {
    chmods,
    fs: {
      existsSync: (path: string) => existing.includes(path),
      chmodSync: (path: string, mode: number) => {
        if (failChmod) throw new Error('EPERM')
        chmods.push([path, mode])
      }
    }
  }
}

describe('spawnHelperCandidates', () => {
  it('lists the local builds before the shipped prebuild, like node-pty loads them', () => {
    expect(spawnHelperCandidates('/app/node_modules/node-pty', 'darwin', 'arm64')).toEqual([
      '/app/node_modules/node-pty/build/Release/spawn-helper',
      '/app/node_modules/node-pty/build/Debug/spawn-helper',
      '/app/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper'
    ])
  })

  it('points into app.asar.unpacked when the package resolves inside the asar archive', () => {
    expect(
      spawnHelperCandidates(
        '/Applications/x.app/Contents/Resources/app.asar/node_modules/node-pty',
        'darwin',
        'x64'
      )
    ).toContain(
      '/Applications/x.app/Contents/Resources/app.asar.unpacked/node_modules/node-pty/prebuilds/darwin-x64/spawn-helper'
    )
  })
})

describe('ensureSpawnHelperExecutable', () => {
  const packageDir = '/app/node_modules/node-pty'
  const prebuild = '/app/node_modules/node-pty/prebuilds/darwin-x64/spawn-helper'

  it('marks the first existing helper as executable', () => {
    const { fs, chmods } = fakeFs([prebuild])

    expect(ensureSpawnHelperExecutable(packageDir, { platform: 'darwin', arch: 'x64', fs })).toBe(
      prebuild
    )
    expect(chmods).toEqual([[prebuild, 0o755]])
  })

  it('does nothing on Windows, which has no spawn-helper', () => {
    const { fs, chmods } = fakeFs([prebuild])

    expect(
      ensureSpawnHelperExecutable(packageDir, { platform: 'win32', arch: 'x64', fs })
    ).toBeNull()
    expect(chmods).toEqual([])
  })

  it('returns null when no helper exists', () => {
    const { fs, chmods } = fakeFs([])

    expect(
      ensureSpawnHelperExecutable(packageDir, { platform: 'darwin', arch: 'x64', fs })
    ).toBeNull()
    expect(chmods).toEqual([])
  })

  it('is best-effort when chmod fails (read-only install)', () => {
    const { fs } = fakeFs([prebuild], true)

    expect(ensureSpawnHelperExecutable(packageDir, { platform: 'darwin', arch: 'x64', fs })).toBe(
      prebuild
    )
  })
})
