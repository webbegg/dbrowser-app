import { describe, expect, it } from 'vitest'
import { createTrustStore, type TrustFs } from './trustStore'

const FILE = '/data/trusted-projects.json'

interface FakeFs extends TrustFs {
  files: Map<string, string>
  dirs: string[]
  renames: Array<[string, string]>
  failWrites: boolean
}

function createFakeFs(initial: Record<string, string> = {}): FakeFs {
  const fs: FakeFs = {
    files: new Map(Object.entries(initial)),
    dirs: [],
    renames: [],
    failWrites: false,
    async readFile(p) {
      const data = fs.files.get(p)
      if (data === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return data
    },
    async writeFile(p, d) {
      if (fs.failWrites) throw Object.assign(new Error('EROFS'), { code: 'EROFS' })
      // Yield so concurrent callers interleave if the store does not serialize them.
      await Promise.resolve()
      fs.files.set(p, d)
    },
    async rename(a, b) {
      const data = fs.files.get(a)
      if (data === undefined) throw new Error('rename source missing')
      fs.files.delete(a)
      fs.files.set(b, data)
      fs.renames.push([a, b])
    },
    async mkdir(p) {
      fs.dirs.push(p)
    }
  }
  return fs
}

describe('trust store', () => {
  it('treats a missing file as nothing trusted', async () => {
    const store = createTrustStore(FILE, createFakeFs())
    expect(await store.isTrusted('/work/app')).toBe(false)
  })

  it('persists trust so a new instance re-reads it', async () => {
    const fs = createFakeFs()
    await createTrustStore(FILE, fs).trust('/work/app')

    const fresh = createTrustStore(FILE, fs)
    expect(await fresh.isTrusted('/work/app')).toBe(true)
    expect(await fresh.isTrusted('/work/other')).toBe(false)
  })

  it('stores the documented file format', async () => {
    const fs = createFakeFs()
    await createTrustStore(FILE, fs).trust('/work/app')

    const parsed = JSON.parse(fs.files.get(FILE) as string)
    expect(parsed.version).toBe(1)
    expect(Object.keys(parsed.projects)).toEqual(['/work/app'])
    expect(new Date(parsed.projects['/work/app'].trustedAt).toISOString()).toBe(
      parsed.projects['/work/app'].trustedAt
    )
  })

  it('treats a repo and its subfolder as distinct projects', async () => {
    const store = createTrustStore(FILE, createFakeFs())
    await store.trust('/work/repo')

    expect(await store.isTrusted('/work/repo')).toBe(true)
    expect(await store.isTrusted('/work/repo/apps/web')).toBe(false)
  })

  it('keeps previously trusted projects when trusting another', async () => {
    const store = createTrustStore(FILE, createFakeFs())
    await store.trust('/work/a')
    await store.trust('/work/b')

    expect(await store.isTrusted('/work/a')).toBe(true)
    expect(await store.isTrusted('/work/b')).toBe(true)
  })

  it('creates the parent directory before writing', async () => {
    const fs = createFakeFs()
    await createTrustStore(FILE, fs).trust('/work/app')
    expect(fs.dirs).toEqual(['/data'])
  })

  it('writes through a temp file and renames it over the store', async () => {
    const fs = createFakeFs()
    await createTrustStore(FILE, fs).trust('/work/app')

    expect(fs.renames).toHaveLength(1)
    const [from, to] = fs.renames[0]
    expect(to).toBe(FILE)
    expect(from).not.toBe(FILE)
    expect([...fs.files.keys()]).toEqual([FILE])
  })

  it('serializes concurrent trust calls so no key is lost', async () => {
    const fs = createFakeFs()
    const store = createTrustStore(FILE, fs)
    await Promise.all([store.trust('/work/a'), store.trust('/work/b'), store.trust('/work/c')])

    const fresh = createTrustStore(FILE, fs)
    expect(await fresh.isTrusted('/work/a')).toBe(true)
    expect(await fresh.isTrusted('/work/b')).toBe(true)
    expect(await fresh.isTrusted('/work/c')).toBe(true)
  })
})

describe('trust store fail-closed behavior', () => {
  it.each([
    ['invalid JSON', '{not json'],
    ['a JSON array', '[]'],
    ['a missing projects map', '{"version":1}'],
    ['a null projects map', '{"version":1,"projects":null}']
  ])('treats %s as untrusted and recovers on the next trust', async (_label, content) => {
    const fs = createFakeFs({ [FILE]: content })
    const store = createTrustStore(FILE, fs)
    expect(await store.isTrusted('/work/app')).toBe(false)

    await store.trust('/work/app')
    expect(JSON.parse(fs.files.get(FILE) as string).projects['/work/app']).toBeDefined()
    expect(await createTrustStore(FILE, fs).isTrusted('/work/app')).toBe(true)
  })

  it('does not treat inherited object keys as trusted', async () => {
    const store = createTrustStore(FILE, createFakeFs())
    await store.trust('/work/app')
    expect(await store.isTrusted('__proto__')).toBe(false)
    expect(await store.isTrusted('constructor')).toBe(false)
  })

  it('rejects when the write fails and leaves no store file behind', async () => {
    const fs = createFakeFs()
    fs.failWrites = true
    const store = createTrustStore(FILE, fs)

    await expect(store.trust('/work/app')).rejects.toThrow('EROFS')
    expect(fs.files.size).toBe(0)
    expect(await store.isTrusted('/work/app')).toBe(false)
  })

  it('preserves the existing store when a later write fails', async () => {
    const fs = createFakeFs()
    const store = createTrustStore(FILE, fs)
    await store.trust('/work/a')
    const before = fs.files.get(FILE)

    fs.failWrites = true
    await expect(store.trust('/work/b')).rejects.toThrow('EROFS')
    expect(fs.files.get(FILE)).toBe(before)

    fs.failWrites = false
    await store.trust('/work/b')
    expect(await store.isTrusted('/work/a')).toBe(true)
    expect(await store.isTrusted('/work/b')).toBe(true)
  })
})
