/**
 * A project's embedded browser as its page shows it. The controls (back,
 * forward, reload, URL bar, pick element, unseen-error badge, dev server
 * control) sit in the page's titlebar, with the loading bar along its
 * bottom edge; the surface fills everything
 * below it. The surface is a `BrowserSurfaceSlot`: the browser host places
 * the project's `<webview>` over it while a page shows, and an overlay
 * replaces it otherwise (empty, unreachable, crashed, unavailable; see
 * `browserOverlay`).
 */
import { useState } from 'react'

import { BrowserSurfaceSlot } from '@renderer/browser/BrowserSurfaceSlot'
import { displayedPageUrl, isBlankPage } from '@renderer/browser/browserView.logic'
import { DevServerControl } from '@renderer/components/devServer/DevServerControl'
import { isElectron } from '@renderer/lib/env'
import { useProjectLocalServers } from '@renderer/localServersStore'
import { BrowserToolbar } from './BrowserToolbar'
import { togglePreviewPick, usePreviewPicking } from './previewPick'
import { UnseenErrorBadge } from './UnseenErrorBadge'
import {
  BrowserCrashed,
  BrowserEmptyState,
  BrowserUnavailable,
  BrowserUnreachable
} from './BrowserStates'
import { reportInvalidAddress, useProjectBrowser } from './useProjectBrowser'

const UNAVAILABLE = 'The browser is only available in the desktop app.'

/**
 * The browser's controls, laid out to fill the titlebar between its fixed
 * ends. Focus inside them is browser focus (`previewFocus`): the browser's
 * shortcuts work from the URL bar and buttons. While the URL bar is focused,
 * local servers are looked for and offered as suggestions.
 */
export function ProjectBrowserControls({
  projectId,
  projectTitle
}: {
  projectId: string
  projectTitle: string
}): React.JSX.Element {
  const browser = useProjectBrowser(projectId)
  const { state } = browser
  const [urlBarFocused, setUrlBarFocused] = useState(false)
  const localServers = useProjectLocalServers(projectId, urlBarFocused)
  const picking = usePreviewPicking(projectId)
  return (
    <div className="contents" data-preview-chrome={projectId}>
      <BrowserToolbar
        url={displayedPageUrl(state)}
        loading={state.loading}
        canGoBack={state.attached && state.canGoBack}
        canGoForward={state.attached && state.canGoForward}
        canReload={state.attached && (state.failure !== null || !isBlankPage(state.url))}
        inputDisabled={!state.attached}
        onBack={browser.goBack}
        onForward={browser.goForward}
        onReload={browser.retry}
        onOpen={browser.open}
        onInvalidInput={reportInvalidAddress}
        suggestions={localServers}
        onEditingChange={setUrlBarFocused}
        pick={{
          pressed: picking,
          disabled: !state.attached && !picking,
          onToggle: () => void togglePreviewPick(projectId)
        }}
        trailing={
          <>
            <UnseenErrorBadge projectId={projectId} />
            <DevServerControl projectId={projectId} projectTitle={projectTitle} />
          </>
        }
      />
    </div>
  )
}

/** The browser's surface, or the state that covers it. */
export function ProjectBrowser({
  projectId,
  projectTitle
}: {
  projectId: string
  projectTitle: string
}): React.JSX.Element {
  const browser = useProjectBrowser(projectId)
  const { state, error, overlay } = browser

  return (
    <div className="relative min-h-0 flex-1">
      <BrowserSurfaceSlot
        projectId={projectId}
        visible={overlay === 'page'}
        className="absolute inset-0"
      />
      {overlay === 'page' ? null : (
        <div className="absolute inset-0 overflow-auto bg-background">
          {overlay === 'empty' ? (
            <BrowserEmptyState
              projectId={projectId}
              projectTitle={projectTitle}
              onOpen={browser.open}
            />
          ) : overlay === 'unreachable' && state.failure ? (
            <BrowserUnreachable failure={state.failure} onRetry={browser.retry} />
          ) : overlay === 'crashed' ? (
            <BrowserCrashed onReload={browser.recoverCrash} />
          ) : (
            <BrowserUnavailable
              message={error ?? UNAVAILABLE}
              onRetry={isElectron ? browser.remount : undefined}
            />
          )}
        </div>
      )}
    </div>
  )
}
