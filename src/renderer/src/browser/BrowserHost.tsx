// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The embedded browser's host, mounted once beside the router outlet so
 * every project's `<webview>` survives route changes: one per project whose
 * page was opened in this window, positioned over that page's slot while it
 * shows (see `browserSurfaceStore`). Nothing outside the desktop app.
 *
 * Upstream: `ElectronBrowserHost` of t3code
 * (`apps/web/src/browser/ElectronBrowserHost.tsx`), one guest per project
 * instead of per thread tab.
 */
import { isElectron } from '@renderer/lib/env'
import { useBrowserSurfaceStore } from './browserSurfaceStore'
import { HostedBrowserWebview } from './HostedBrowserWebview'

export function BrowserHost(): React.JSX.Element | null {
  const projectIds = useBrowserSurfaceStore((state) => state.openedProjectIds)
  if (!isElectron) return null
  return (
    <div className="contents" data-browser-host>
      {projectIds.map((projectId) => (
        <HostedBrowserWebview key={projectId} projectId={projectId} />
      ))}
    </div>
  )
}
