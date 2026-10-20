/**
 * A project's embedded browser as its page shows it: the toolbar (navigation,
 * URL bar, dev server control) over the browser's area. The area is a
 * `BrowserSurfaceSlot`: the browser host places the project's `<webview>`
 * over it while a page shows, and an overlay replaces it otherwise (empty,
 * unreachable, crashed, unavailable; see `browserOverlay`).
 *
 * Toolbar actions go through `previewStore`; a refused action becomes a
 * toast. A failed load is retried by opening its URL again (main reloads the
 * current URL instead of navigating).
 */
import { detachedPreviewState } from '@shared/contracts/preview'
import { BrowserSurfaceSlot } from '@renderer/browser/BrowserSurfaceSlot'
import { useBrowserSurfaceStore } from '@renderer/browser/browserSurfaceStore'
import {
  browserOverlay,
  crashRecoveryAction,
  displayedPageUrl,
  isBlankPage,
  type BrowserOverlay
} from '@renderer/browser/browserView.logic'
import { DevServerControl } from '@renderer/components/devServer/DevServerControl'
import { toastManager } from '@renderer/components/ui/toast'
import { isElectron } from '@renderer/lib/env'
import { usePreviewStore } from '@renderer/previewStore'
import { BrowserToolbar } from './BrowserToolbar'
import {
  BrowserCrashed,
  BrowserEmptyState,
  BrowserUnavailable,
  BrowserUnreachable
} from './BrowserStates'

const UNAVAILABLE = 'The browser is only available in the desktop app.'

function reportFailure(title: string, cause: unknown): void {
  toastManager.add({
    type: 'error',
    title,
    description: cause instanceof Error ? cause.message : 'An error occurred.'
  })
}

export function ProjectBrowser({
  projectId,
  projectTitle
}: {
  projectId: string
  projectTitle: string
}): React.JSX.Element {
  const entry = usePreviewStore((state) => state.projects[projectId])
  const navigatePreview = usePreviewStore((state) => state.navigatePreview)
  const goBack = usePreviewStore((state) => state.goBack)
  const goForward = usePreviewStore((state) => state.goForward)
  const reload = usePreviewStore((state) => state.reload)
  const remount = useBrowserSurfaceStore((state) => state.remount)
  const state = entry?.state ?? detachedPreviewState(projectId)
  const error = entry?.error ?? null
  const overlay: BrowserOverlay = isElectron ? browserOverlay({ state, error }) : 'unavailable'

  const open = (url: string): void => {
    void navigatePreview(projectId, url).catch((cause: unknown) =>
      reportFailure('Could not open the page', cause)
    )
  }

  const retry = (): void => {
    if (state.failure) open(state.failure.url)
    else
      void reload(projectId).catch((cause: unknown) =>
        reportFailure('Could not reload the page', cause)
      )
  }

  const recoverCrash = (): void => {
    if (crashRecoveryAction(state) === 'remount') {
      remount(projectId)
      return
    }
    // The guest may be gone by now: mount a fresh one then.
    void reload(projectId).catch(() => remount(projectId))
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BrowserToolbar
        url={displayedPageUrl(state)}
        loading={state.loading}
        canGoBack={state.attached && state.canGoBack}
        canGoForward={state.attached && state.canGoForward}
        canReload={state.attached && (state.failure !== null || !isBlankPage(state.url))}
        inputDisabled={!state.attached}
        onBack={() =>
          void goBack(projectId).catch((cause: unknown) =>
            reportFailure('Could not go back', cause)
          )
        }
        onForward={() =>
          void goForward(projectId).catch((cause: unknown) =>
            reportFailure('Could not go forward', cause)
          )
        }
        onReload={retry}
        onOpen={open}
        onInvalidInput={() =>
          toastManager.add({
            type: 'error',
            title: 'Could not open the page',
            description: 'Only http and https pages can be opened.'
          })
        }
        trailing={<DevServerControl projectId={projectId} projectTitle={projectTitle} />}
      />
      <div className="relative min-h-0 flex-1">
        <BrowserSurfaceSlot
          projectId={projectId}
          visible={overlay === 'page'}
          className="absolute inset-0"
        />
        {overlay === 'page' ? null : (
          <div className="absolute inset-0 overflow-auto bg-background">
            {overlay === 'empty' ? (
              <BrowserEmptyState projectId={projectId} projectTitle={projectTitle} onOpen={open} />
            ) : overlay === 'unreachable' && state.failure ? (
              <BrowserUnreachable failure={state.failure} onRetry={retry} />
            ) : overlay === 'crashed' ? (
              <BrowserCrashed onReload={recoverCrash} />
            ) : (
              <BrowserUnavailable
                message={error ?? UNAVAILABLE}
                onRetry={isElectron ? () => remount(projectId) : undefined}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}
