// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * One project's `<webview>`, owned by the browser host so it outlives the
 * project page. It reads the partition main minted for the project, mounts
 * the guest on `about:blank` (a guest needs a `src` to attach, and main's
 * attach gate allows it), registers it once attached, and sits over the
 * project page's slot while one shows it (off-screen otherwise).
 *
 * It also loads the dev server's URL on its own (see `autoLoadDecision`):
 * living outside the router, it does so even while another page is shown.
 * A remount (the surface generation changed) reads the partition again and
 * mounts a fresh guest, into which the dev server URL loads again.
 *
 * Upstream: `HostedBrowserWebview` of t3code
 * (`apps/web/src/browser/HostedBrowserWebview.tsx`), without viewports,
 * recording, server tabs or automatic crash recovery.
 */
import { useEffect, useRef, useState } from 'react'

import { PREVIEW_WEBVIEW_PREFERENCES } from '@shared/contracts/preview'
import { useDevServerStore } from '@renderer/devServerStore'
import { isMacPlatform } from '@renderer/lib/utils'
import { usePreviewStore } from '@renderer/previewStore'
import { autoLoadDecision } from './browserView.logic'
import { useBrowserSurfaceStore } from './browserSurfaceStore'
import { hostedWebviewStyle } from './hostedWebviewStyle.logic'

/** The `<webview>` methods used here (Electron's `WebviewTag`). */
interface ElectronWebview extends HTMLWebViewElement {
  getWebContentsId: () => number
}

const KEEP_PAINTABLE = typeof navigator !== 'undefined' && isMacPlatform(navigator.platform)

/**
 * Loads the dev server URL into the guest when `autoLoadDecision` says so.
 * A run counts as handled until the server stops or the guest goes away (a
 * remounted guest starts empty, so the URL loads again).
 */
function useDevServerAutoLoad(projectId: string): void {
  const attached = usePreviewStore((state) => state.projects[projectId]?.state.attached ?? false)
  const pageUrl = usePreviewStore((state) => state.projects[projectId]?.state.url ?? '')
  const failureUrl = usePreviewStore(
    (state) => state.projects[projectId]?.state.failure?.url ?? null
  )
  const devServerUrl = useDevServerStore((state) => {
    const current = state.projects[projectId]?.state
    return current?.status === 'running' ? current.url : null
  })
  const handledUrl = useRef<string | null>(null)
  const homeUrl = useRef<string | null>(null)

  useEffect(() => {
    if (!attached || devServerUrl === null) handledUrl.current = null
    const decision = autoLoadDecision({
      attached,
      devServerUrl,
      handledUrl: handledUrl.current,
      homeUrl: homeUrl.current,
      pageUrl,
      failureUrl
    })
    if (decision.kind === 'wait' || devServerUrl === null) return
    handledUrl.current = devServerUrl
    homeUrl.current = devServerUrl
    if (decision.kind === 'navigate') {
      void usePreviewStore
        .getState()
        .navigatePreview(projectId, decision.url)
        .catch((cause: unknown) => console.warn('Could not open the dev server.', cause))
    }
  }, [attached, devServerUrl, failureUrl, pageUrl, projectId])
}

export function HostedBrowserWebview({ projectId }: { projectId: string }): React.JSX.Element {
  const rect = useBrowserSurfaceStore((state) => state.surfaces[projectId]?.rect ?? null)
  const visible = useBrowserSurfaceStore((state) => state.surfaces[projectId]?.visible ?? false)
  const generation = useBrowserSurfaceStore((state) => state.generations[projectId] ?? 0)
  const [partition, setPartition] = useState<{ generation: number; name: string } | null>(null)
  const webviewRef = useRef<ElectronWebview | null>(null)
  const ready = partition !== null && partition.generation === generation

  useDevServerAutoLoad(projectId)

  // The partition is fixed once the guest attaches, so it is read first.
  // A remount reads it again (a failed read is retried that way).
  useEffect(() => {
    let disposed = false
    void usePreviewStore
      .getState()
      .loadPartition(projectId)
      .then((name) => {
        if (!disposed && name !== null) setPartition({ generation, name })
      })
    return () => {
      disposed = true
    }
  }, [generation, projectId])

  // Registers the guest once attached; `dom-ready` retries when `did-attach`
  // came too early for `getWebContentsId()`.
  useEffect(() => {
    const webview = webviewRef.current
    if (!ready || !webview) return
    let disposed = false
    let registeredId: number | null = null
    const register = (): void => {
      let webContentsId: number
      try {
        webContentsId = webview.getWebContentsId()
      } catch {
        return
      }
      if (!Number.isInteger(webContentsId) || webContentsId <= 0) return
      if (webContentsId === registeredId) return
      registeredId = webContentsId
      void usePreviewStore
        .getState()
        .registerPreview(projectId, webContentsId)
        .then((accepted) => {
          if (!accepted && !disposed && registeredId === webContentsId) registeredId = null
        })
    }
    // A click inside the guest reaches this document only as a focus on the
    // webview, so open menus never see the outside press that closes them.
    const dismissHostPopups = (): void => {
      webview.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' })
      )
    }
    webview.addEventListener('did-attach', register)
    webview.addEventListener('dom-ready', register)
    webview.addEventListener('focus', dismissHostPopups)
    register()
    return () => {
      disposed = true
      webview.removeEventListener('did-attach', register)
      webview.removeEventListener('dom-ready', register)
      webview.removeEventListener('focus', dismissHostPopups)
    }
  }, [projectId, ready])

  const style = hostedWebviewStyle({ rect, visible, keepPaintable: KEEP_PAINTABLE })

  return (
    <div
      className="fixed overflow-hidden bg-background"
      style={style}
      aria-hidden={visible ? undefined : true}
      data-browser-webview={projectId}
    >
      {ready ? (
        <webview
          key={partition.generation}
          ref={(node) => {
            webviewRef.current = node as ElectronWebview | null
          }}
          src="about:blank"
          // `<webview>` attributes Electron reads when the guest attaches.
          // eslint-disable-next-line react/no-unknown-property
          partition={partition.name}
          // eslint-disable-next-line react/no-unknown-property
          webpreferences={PREVIEW_WEBVIEW_PREFERENCES}
          className="flex size-full bg-white"
        />
      ) : null}
    </div>
  )
}
