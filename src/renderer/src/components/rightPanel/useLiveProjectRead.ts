/**
 * Keeps a right panel view of one project live: it reads now, again when the
 * window regains focus, and on an interval while the window is visible (not
 * while it is hidden), so what an agent changes appears without a reload.
 *
 * `forceOnFocus` asks the focus read to skip main's cache (the pull request
 * header). Without `intervalMs` the view reads only now and on focus. A new
 * `rereadKey` reads again at once, as the view being shown again does.
 */
import { useEffect } from 'react'

import type { ProjectRefreshOptions } from '@renderer/projectReadStore'

export function useLiveProjectRead(
  refresh: (projectId: string, options?: ProjectRefreshOptions) => Promise<void>,
  projectId: string,
  options: {
    readonly intervalMs?: number
    readonly forceOnFocus?: boolean
    readonly rereadKey?: string
  } = {}
): void {
  const { intervalMs, forceOnFocus = false, rereadKey } = options
  useEffect(() => {
    const onFocus = (): void => {
      void refresh(projectId, forceOnFocus ? { force: true } : undefined)
    }
    const onInterval = (): void => {
      if (document.visibilityState === 'visible') void refresh(projectId)
    }
    void refresh(projectId)
    const timer = intervalMs === undefined ? undefined : setInterval(onInterval, intervalMs)
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [projectId, refresh, intervalMs, forceOnFocus, rereadKey])
}
