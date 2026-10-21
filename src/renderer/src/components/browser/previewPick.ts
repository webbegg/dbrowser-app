/**
 * The browser toolbar's "Pick element" toggle. Main owns the pick (see
 * `src/main/preview/elementPick.ts`) and pushes every change; this module
 * keeps which projects are picking (the toggle's pressed state) from those
 * events, toasts the outcome once per event, and starts or cancels a pick
 * through the bridge. The subscription is made once for the whole app, so
 * several toolbars never toast twice.
 */
import { useEffect } from 'react'
import { create } from 'zustand'

import type { DesktopBridge } from '@shared/contracts'
import { decodePreviewPickEvent, type PreviewPickEvent } from '@shared/contracts/pick'
import { toastManager } from '@renderer/components/ui/toast'

interface PreviewPickStore {
  /** Projects whose page shows the picker. */
  readonly picking: Readonly<Record<string, true>>
}

export const usePreviewPickStore = create<PreviewPickStore>(() => ({ picking: {} }))

function setPicking(projectId: string, active: boolean): void {
  usePreviewPickStore.setState((state) => {
    if ((state.picking[projectId] === true) === active) return state
    const picking = { ...state.picking }
    if (active) picking[projectId] = true
    else delete picking[projectId]
    return { picking }
  })
}

export interface PickToast {
  readonly type: 'success' | 'warning'
  readonly title: string
  readonly description: string
}

/** The toast for a pick event: the outcome, or why it stopped on its own. */
export function pickToast(event: PreviewPickEvent): PickToast | null {
  if (event.status === 'picked') {
    return event.copied
      ? {
          type: 'success',
          title: 'Element picked',
          description: `${event.description} · copied, and available to your agent`
        }
      : {
          type: 'warning',
          title: 'Element picked',
          description: `${event.description} · not copied to the clipboard, but available to your agent`
        }
  }
  if (event.status === 'cancelled' && event.reason !== null) {
    return { type: 'warning', title: 'Pick cancelled', description: event.reason }
  }
  return null
}

/** Applies one pushed event (decoded here; malformed ones are dropped). */
export function handlePreviewPickEvent(value: unknown): void {
  const event = decodePreviewPickEvent(value)
  if (!event) return
  setPicking(event.projectId, event.status === 'picking')
  const toast = pickToast(event)
  if (toast) toastManager.add(toast)
}

function readDesktopBridge(): Partial<DesktopBridge> | undefined {
  return (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

let connected = false

/** Listens to main's pick events, once per app. */
export function connectPreviewPick(
  readBridge: () => Partial<DesktopBridge> | undefined = readDesktopBridge
): void {
  if (connected) return
  const subscribe = readBridge()?.onPreviewPick
  if (!subscribe) return
  connected = true
  subscribe((event) => handlePreviewPickEvent(event))
}

/** The message of a rejected bridge call, without Electron's IPC prefix. */
function failureMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : ''
  const stripped = message
    .replace(/^Error invoking remote method '[^']*': /, '')
    .replace(/^\w*Error: /, '')
  return stripped || 'An error occurred.'
}

const PICK_FAILED = 'Could not pick an element'

/** Starts picking in the project's page, or cancels the active pick. */
export async function togglePreviewPick(
  projectId: string,
  readBridge: () => Partial<DesktopBridge> | undefined = readDesktopBridge
): Promise<void> {
  const bridge = readBridge()
  const active = usePreviewPickStore.getState().picking[projectId] === true
  try {
    if (active) {
      if (!bridge?.cancelPreviewPick) throw new Error('Element pick needs the desktop app.')
      setPicking(projectId, false)
      await bridge.cancelPreviewPick({ projectId })
      return
    }
    if (!bridge?.startPreviewPick) throw new Error('Element pick needs the desktop app.')
    await bridge.startPreviewPick({ projectId })
  } catch (cause) {
    setPicking(projectId, false)
    toastManager.add({ type: 'error', title: PICK_FAILED, description: failureMessage(cause) })
  }
}

/** Whether the project's page shows the picker (subscribes to main's events once). */
export function usePreviewPicking(projectId: string): boolean {
  useEffect(() => connectPreviewPick(), [])
  return usePreviewPickStore((state) => state.picking[projectId] === true)
}
