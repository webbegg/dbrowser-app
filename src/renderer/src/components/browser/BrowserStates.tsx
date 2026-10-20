// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * What covers the project browser while it shows no page: the empty state
 * (start the dev server, or open its URL, or a local server started
 * elsewhere), the unreachable page (a load
 * failed), the crashed page, and a browser that could not start. Each fills
 * the browser's area; the guest is hidden meanwhile.
 *
 * Upstream: `PreviewUnreachable` of t3code
 * (`apps/web/src/components/preview/PreviewUnreachable.tsx`) for the error
 * pages' layout, and its `PreviewEmptyState` for the local servers group.
 */
import { GlobeIcon, PlayIcon, SquareTerminalIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import type { PreviewLoadFailure } from '@shared/contracts/preview'
import { describeLoadFailure } from '@renderer/browser/browserView.logic'
import { useDevServerRun } from '@renderer/components/devServer/useDevServerRun'
import { Button } from '@renderer/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@renderer/components/ui/empty'
import { Spinner } from '@renderer/components/ui/spinner'
import { useDevServerStore } from '@renderer/devServerStore'
import { devServerControl, EMPTY_DEV_SERVER } from '@renderer/devServerStore.logic'
import { useProjectLocalServers } from '@renderer/localServersStore'
import { useTerminalStore } from '@renderer/terminalStore'
import { LocalServerList } from './LocalServerList'

/**
 * The empty browser: what the dev server is doing, and how to get a page,
 * including the local servers listening elsewhere (looked for while shown).
 */
export function BrowserEmptyState({
  projectId,
  projectTitle,
  onOpen
}: {
  projectId: string
  projectTitle: string
  onOpen: (url: string) => void
}): React.JSX.Element {
  const entry = useDevServerStore((state) => state.projects[projectId]) ?? EMPTY_DEV_SERVER
  const loadDevServer = useDevServerStore((state) => state.loadDevServer)
  const showDevServerOutput = useTerminalStore((state) => state.showDevServerOutput)
  const { run, dialog } = useDevServerRun(projectId, projectTitle)
  const localServers = useProjectLocalServers(projectId, true)
  const { state, info, loadError } = entry
  const control = devServerControl(entry)

  let title: string
  let description: ReactNode
  let content: ReactNode = null
  if (state.status === 'running') {
    title = 'Opening the app'
    description = <span className="break-all font-mono text-xs">{state.url}</span>
    content = (
      <Button size="sm" variant="outline" onClick={() => onOpen(state.url)}>
        <GlobeIcon />
        Open
      </Button>
    )
  } else if (state.status === 'installing' || state.status === 'starting') {
    title = state.status === 'installing' ? 'Installing dependencies' : 'Starting the dev server'
    description = 'The app opens here once the dev server answers.'
    content = (
      <Button size="sm" variant="outline" onClick={() => showDevServerOutput(projectId)}>
        <SquareTerminalIcon />
        Show output
      </Button>
    )
  } else {
    title = 'Start the dev server'
    description =
      state.status === 'error'
        ? state.message
        : loadError !== null
          ? `Could not read the project: ${loadError}`
          : info?.problem
            ? info.problem.message
            : info?.plan
              ? `Runs ${info.plan.devCommand} and opens the app here.`
              : 'The app opens here once the dev server runs.'
    content =
      loadError !== null ? (
        <Button size="sm" variant="outline" onClick={() => void loadDevServer(projectId)}>
          Retry
        </Button>
      ) : (
        <Button size="sm" disabled={control.action !== 'run' || control.disabled} onClick={run}>
          <PlayIcon />
          Run dev server
        </Button>
      )
  }

  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          {state.status === 'running' ||
          state.status === 'installing' ||
          state.status === 'starting' ? (
            <Spinner />
          ) : (
            <GlobeIcon />
          )}
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>{content}</EmptyContent>
      <LocalServerList servers={localServers} onOpen={onOpen} />
      {dialog}
    </Empty>
  )
}

/** Chromium's error page shape: an icon, a title, the reason, the raw error, one action. */
function BrowserErrorPage({
  title,
  children,
  label,
  actions
}: {
  title: string
  children: ReactNode
  label?: string
  actions: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex h-full min-h-0 w-full overflow-y-auto bg-background">
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col px-8 py-12 sm:py-16">
        <ErrorIcon className="mb-6 size-12 text-muted-foreground/70" />
        <h2 className="mb-3 font-semibold text-2xl text-foreground leading-tight">{title}</h2>
        <div className="text-muted-foreground text-sm leading-relaxed">{children}</div>
        {label ? (
          <div className="mt-8 text-muted-foreground/70 text-xs uppercase tracking-wide">
            {label}
          </div>
        ) : null}
        <div className="mt-auto flex items-center justify-end gap-2 pt-8">{actions}</div>
      </div>
    </div>
  )
}

export function BrowserUnreachable({
  failure,
  onRetry
}: {
  failure: PreviewLoadFailure
  onRetry: () => void
}): React.JSX.Element {
  const { host, reason, label } = describeLoadFailure(failure)
  return (
    <BrowserErrorPage
      title="This site can’t be reached"
      label={label}
      actions={
        <Button type="button" size="sm" onClick={onRetry}>
          Retry
        </Button>
      }
    >
      <p>
        <span className="font-semibold text-foreground">{host}</span>: {reason}.
      </p>
      <p className="mt-2 break-all font-mono text-xs">{failure.url}</p>
    </BrowserErrorPage>
  )
}

export function BrowserCrashed({ onReload }: { onReload: () => void }): React.JSX.Element {
  return (
    <BrowserErrorPage
      title="This page crashed"
      actions={
        <Button type="button" size="sm" onClick={onReload}>
          Reload
        </Button>
      }
    >
      <p>The page’s process stopped. Reload it to continue.</p>
    </BrowserErrorPage>
  )
}

export function BrowserUnavailable({
  message,
  onRetry
}: {
  message: string
  onRetry?: () => void
}): React.JSX.Element {
  return (
    <BrowserErrorPage
      title="The browser could not start"
      actions={
        onRetry ? (
          <Button type="button" size="sm" onClick={onRetry}>
            Retry
          </Button>
        ) : null
      }
    >
      <p>{message}</p>
    </BrowserErrorPage>
  )
}

function ErrorIcon({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg
      aria-hidden
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      className={className}
    >
      <path d="M16 12 L48 12 L48 52 L16 52 Z" />
      <path d="M22 22 L42 22 M22 30 L36 30 M22 38 L40 38" strokeLinecap="round" />
      <path d="M52 8 L12 56" strokeLinecap="round" />
    </svg>
  )
}
