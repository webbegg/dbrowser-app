/**
 * The browser host's auto-load: loads the dev server's URL into a project's
 * guest when `autoLoadDecision` says so, from the preview and dev server
 * stores. Lives in the host, so it runs while another page is shown.
 */
import { useEffect, useRef } from 'react'

import { useDevServerStore } from '@renderer/devServerStore'
import { usePreviewStore } from '@renderer/previewStore'
import { autoLoadDecision } from './browserView.logic'

/**
 * Loads the dev server URL into the guest when `autoLoadDecision` says so.
 * A run counts as handled until the server stops or the guest goes away (a
 * remounted guest starts empty, so the URL loads again). A rejected load
 * leaves the run unhandled, so the next state change retries it (no retry
 * loop: only a new push re-runs the decision).
 */
export function useDevServerAutoLoad(projectId: string): void {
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
      const runUrl = devServerUrl
      void usePreviewStore
        .getState()
        .navigatePreview(projectId, decision.url)
        .catch((cause: unknown) => {
          console.warn('Could not open the dev server.', cause)
          // Not handled after all: the next state change of this run retries.
          if (handledUrl.current === runUrl) handledUrl.current = null
        })
    }
  }, [attached, devServerUrl, failureUrl, pageUrl, projectId])
}
