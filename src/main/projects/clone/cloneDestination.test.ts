import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  CloneDestinationError,
  discardCloneDestination,
  prepareCloneDestination
} from './cloneDestination'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dbrowser-clone-destination-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('prepareCloneDestination', () => {
  it('accepts a missing destination, which git will create', async () => {
    await expect(prepareCloneDestination(join(root, 'app'))).resolves.toEqual({
      destinationPath: join(root, 'app'),
      existedBefore: false
    })
  })

  it('accepts an empty directory', async () => {
    await mkdir(join(root, 'app'))
    await expect(prepareCloneDestination(join(root, 'app'))).resolves.toEqual({
      destinationPath: join(root, 'app'),
      existedBefore: true
    })
  })

  it('rejects a directory that is not empty', async () => {
    await mkdir(join(root, 'app'))
    await writeFile(join(root, 'app', 'notes.txt'), 'mine')
    const error = await prepareCloneDestination(join(root, 'app')).catch((cause) => cause)
    expect(error).toBeInstanceOf(CloneDestinationError)
    expect(error.message).toBe(`Destination already exists and is not empty: ${join(root, 'app')}`)
  })

  it('rejects a file in the destination', async () => {
    await writeFile(join(root, 'app'), 'not a directory')
    await expect(prepareCloneDestination(join(root, 'app'))).rejects.toThrow(
      `Destination already exists and is not a directory: ${join(root, 'app')}`
    )
  })
})

describe('discardCloneDestination', () => {
  it('removes a destination the clone created', async () => {
    const destination = join(root, 'app')
    await mkdir(join(destination, '.git'), { recursive: true })
    await writeFile(join(destination, 'README.md'), 'half')

    await expect(discardCloneDestination(destination, { existedBefore: false })).resolves.toBe(
      'removed'
    )
    expect(await readdir(root)).toEqual([])
  })

  it('empties, but keeps, a destination that existed before the clone', async () => {
    const destination = join(root, 'app')
    await mkdir(join(destination, '.git'), { recursive: true })
    await writeFile(join(destination, 'README.md'), 'half')

    await expect(discardCloneDestination(destination, { existedBefore: true })).resolves.toBe(
      'emptied'
    )
    expect(await readdir(destination)).toEqual([])
  })

  it('keeps files that are not from the clone', async () => {
    const destination = join(root, 'app')
    await mkdir(destination)
    await writeFile(join(destination, 'notes.txt'), 'mine')

    await expect(discardCloneDestination(destination, { existedBefore: false })).resolves.toBe(
      'kept'
    )
    expect(await readdir(destination)).toEqual(['notes.txt'])
  })

  it('treats a missing destination as already discarded', async () => {
    await expect(
      discardCloneDestination(join(root, 'missing'), { existedBefore: false })
    ).resolves.toBe('missing')
  })

  it('never removes a file in place of the destination', async () => {
    await writeFile(join(root, 'app'), 'not a directory')
    await expect(
      discardCloneDestination(join(root, 'app'), { existedBefore: false })
    ).resolves.toBe('kept')
    expect(await readdir(root)).toEqual(['app'])
  })
})
