// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DesktopBridge } from '@shared/contracts'
import type { PreviewPickEvent } from '@shared/contracts/pick'
import { toastManager } from '@renderer/components/ui/toast'
import {
  connectPreviewPick,
  handlePreviewPickEvent,
  pickToast,
  togglePreviewPick,
  usePreviewPickStore
} from './previewPick'

let toast: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  toast = vi.spyOn(toastManager, 'add').mockReturnValue('toast-id')
  usePreviewPickStore.setState({ picking: {} })
})

afterEach(() => {
  vi.restoreAllMocks()
})

const picking = (projectId: string): boolean =>
  usePreviewPickStore.getState().picking[projectId] === true

describe('pickToast', () => {
  it('confirms a pick and says whether it reached the clipboard', () => {
    expect(
      pickToast({ projectId: 'p', status: 'picked', description: '<button> "Save"', copied: true })
    ).toEqual({
      type: 'success',
      title: 'Element picked',
      description: '<button> "Save" · copied, and available to your agent'
    })
    expect(
      pickToast({ projectId: 'p', status: 'picked', description: '<button>', copied: false })
    ).toMatchObject({ type: 'warning', description: expect.stringMatching(/not copied/) })
  })

  it('explains a cancel the user did not ask for, and stays quiet otherwise', () => {
    expect(
      pickToast({ projectId: 'p', status: 'cancelled', reason: 'The page navigated.' })
    ).toEqual({ type: 'warning', title: 'Pick cancelled', description: 'The page navigated.' })
    expect(pickToast({ projectId: 'p', status: 'cancelled', reason: null })).toBeNull()
    expect(pickToast({ projectId: 'p', status: 'picking' })).toBeNull()
  })
})

describe('handlePreviewPickEvent', () => {
  it('tracks the pressed state per project from decoded events only', () => {
    handlePreviewPickEvent({ projectId: 'p', status: 'picking' })
    handlePreviewPickEvent({ projectId: 'q', status: 'picking' })
    expect(picking('p')).toBe(true)
    handlePreviewPickEvent({ projectId: 'p', status: 'picked', description: 'x', copied: true })
    expect(picking('p')).toBe(false)
    expect(picking('q')).toBe(true)
    handlePreviewPickEvent({ projectId: 'q', status: 'nonsense' })
    expect(picking('q')).toBe(true)
    handlePreviewPickEvent({ projectId: 'q', status: 'cancelled', reason: null })
    expect(picking('q')).toBe(false)
    expect(toast).toHaveBeenCalledTimes(1)
  })
})

describe('connectPreviewPick', () => {
  it('subscribes to the bridge once', () => {
    const listeners: Array<(event: PreviewPickEvent) => void> = []
    const onPreviewPick = vi.fn((listener: (event: PreviewPickEvent) => void) => {
      listeners.push(listener)
      return () => undefined
    })
    const bridge = (): Partial<DesktopBridge> => ({ onPreviewPick })
    connectPreviewPick(bridge)
    connectPreviewPick(bridge)
    expect(onPreviewPick).toHaveBeenCalledTimes(1)
    listeners[0]({ projectId: 'p', status: 'picking' })
    expect(picking('p')).toBe(true)
  })
})

describe('togglePreviewPick', () => {
  it('starts a pick, or cancels the active one', async () => {
    const startPreviewPick = vi.fn(async () => undefined)
    const cancelPreviewPick = vi.fn(async () => true)
    const bridge = (): Partial<DesktopBridge> => ({ startPreviewPick, cancelPreviewPick })
    await togglePreviewPick('p', bridge)
    expect(startPreviewPick).toHaveBeenCalledWith({ projectId: 'p' })
    usePreviewPickStore.setState({ picking: { p: true } })
    await togglePreviewPick('p', bridge)
    expect(cancelPreviewPick).toHaveBeenCalledWith({ projectId: 'p' })
  })

  it('shows why a pick could not start and clears the pressed state', async () => {
    const bridge = (): Partial<DesktopBridge> => ({
      startPreviewPick: async () => {
        throw new Error("Open the project's page before picking an element.")
      }
    })
    await togglePreviewPick('p', bridge)
    expect(toast).toHaveBeenCalledWith({
      type: 'error',
      title: 'Could not pick an element',
      description: "Open the project's page before picking an element."
    })
    expect(picking('p')).toBe(false)
    await togglePreviewPick('p', () => undefined)
    expect(toast).toHaveBeenCalledTimes(2)
  })
})
