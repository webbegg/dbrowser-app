import { describe, expect, it, vi } from 'vitest'

import type { GlobalEnvSnapshot } from '@shared/contracts/projectEnv'
import { createGlobalEnvStore, type GlobalEnvBridge } from './globalEnvStore'

const EMPTY: GlobalEnvSnapshot = { secrets: [], secretsAvailable: true }
const WITH_TOKEN: GlobalEnvSnapshot = { secrets: [{ key: 'TOKEN' }], secretsAvailable: true }

describe('createGlobalEnvStore', () => {
  it('never lets a read that started before a write undo it', async () => {
    let answerRead: (snapshot: GlobalEnvSnapshot) => void = () => undefined
    const bridge: GlobalEnvBridge = {
      getGlobalEnv: vi.fn(
        () => new Promise<GlobalEnvSnapshot>((resolve) => (answerRead = resolve))
      ),
      setGlobalSecret: vi.fn(async () => WITH_TOKEN),
      deleteGlobalSecret: vi.fn(async () => EMPTY),
      revealGlobalSecret: vi.fn(async () => 'dummy')
    }
    const store = createGlobalEnvStore(() => bridge)

    const reading = store.getState().load()
    await store.getState().setSecret('TOKEN', 'dummy')
    answerRead(EMPTY)
    await reading

    expect(store.getState().snapshot).toEqual(WITH_TOKEN)
    expect(store.getState().pending).toEqual([])
    expect(JSON.stringify(store.getState())).not.toContain('dummy')
  })

  it('ignores a read that answers while a write is still in flight', async () => {
    let answerWrite: (snapshot: GlobalEnvSnapshot) => void = () => undefined
    const bridge: GlobalEnvBridge = {
      getGlobalEnv: vi.fn(async () => EMPTY),
      setGlobalSecret: vi.fn(
        () => new Promise<GlobalEnvSnapshot>((resolve) => (answerWrite = resolve))
      ),
      deleteGlobalSecret: vi.fn(async () => EMPTY),
      revealGlobalSecret: vi.fn(async () => 'dummy')
    }
    const store = createGlobalEnvStore(() => bridge)

    const writing = store.getState().setSecret('TOKEN', 'dummy')
    await store.getState().load()
    expect(store.getState().snapshot).toBeNull()

    answerWrite(WITH_TOKEN)
    await writing
    expect(store.getState().snapshot).toEqual(WITH_TOKEN)
  })

  it('says it needs the desktop app without a bridge, warning about the failed read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = createGlobalEnvStore(() => undefined)
    await store.getState().load()
    expect(store.getState().loadError).toBe('Global secrets are only available in the desktop app.')
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
    await expect(store.getState().setSecret('TOKEN', 'v')).rejects.toThrow('desktop app')
    expect(store.getState().errors).toEqual({
      TOKEN: 'Global secrets are only available in the desktop app.'
    })
  })
})
