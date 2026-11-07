/**
 * The slim icon rail beside every page: the active workspace's avatar (it
 * opens the launcher; a green dot while the workspace runs something), then
 * the browser, pull requests and the agent panel toggle, with the terminals
 * drawer toggle, the environment and Settings at the bottom. The workspace's
 * buttons are disabled while no workspace is active; Settings never is.
 *
 * The titlebar runs the full window width: the rail starts below it, so the
 * macOS traffic lights sit in the titlebar strip above the rail. Its empty
 * space drags the window.
 */
import { useLocation, useNavigate, type UseNavigateResult } from '@tanstack/react-router'
import {
  BotIcon,
  GitPullRequestArrowIcon,
  GlobeIcon,
  KeyRoundIcon,
  LayoutGridIcon,
  SettingsIcon,
  SquareTerminalIcon,
  type LucideIcon
} from 'lucide-react'
import type { ReactNode } from 'react'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useAgentPanelStore } from '@renderer/agentPanelStore'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { useActiveWorkspaceBusy } from '@renderer/hooks/useActiveWorkspaceBusy'
import { useWorkspaceFit } from '@renderer/hooks/useWorkspaceFit'
import { isElectron } from '@renderer/lib/env'
import { cn } from '@renderer/lib/utils'
import { useProjectTitle } from '@renderer/projectsStore'
import { selectProjectRightPanel, useRightPanelStore } from '@renderer/rightPanelStore'
import { isRightPanelBottomTabShown } from '@renderer/rightPanelStore.logic'
import { showTerminals, toggleTerminals } from '@renderer/rightPanelTerminals'
import { WORKSPACE_RAIL_WIDTH } from '@renderer/workspaceLayout.logic'
import { useWorkspaceLayoutStore } from '@renderer/workspaceLayoutStore'

/** The widths the panels render at: a panel hidden for space reads as not shown. */
function useShownWorkspaceFit(): ReturnType<typeof useWorkspaceFit> {
  return useWorkspaceFit(useWorkspaceLayoutStore((state) => state.rightProjectId))
}

type Navigate = UseNavigateResult<string>

/** A page of the active workspace, reached from the rail. */
interface WorkspaceRailDestination {
  readonly label: string
  readonly icon: LucideIcon
  readonly isCurrent: (pathname: string) => boolean
  readonly open: (navigate: Navigate, projectId: string) => Promise<void>
}

const BROWSER: WorkspaceRailDestination = {
  label: 'Browser',
  icon: GlobeIcon,
  isCurrent: isBrowserPage,
  open: (navigate, projectId) => navigate({ to: '/projects/$projectId', params: { projectId } })
}

const PULL_REQUESTS: WorkspaceRailDestination = {
  label: 'Pull requests',
  icon: GitPullRequestArrowIcon,
  isCurrent: (pathname) => pathname === '/pull-requests',
  open: (navigate) => navigate({ to: '/pull-requests' })
}

const ENVIRONMENT: WorkspaceRailDestination = {
  label: 'Environment',
  icon: KeyRoundIcon,
  isCurrent: (pathname) => pathname === '/environment',
  open: (navigate) => navigate({ to: '/environment' })
}

function isBrowserPage(pathname: string): boolean {
  return pathname.startsWith('/projects/')
}

function RailButton({
  label,
  current = false,
  pressed,
  disabled = false,
  onClick,
  children
}: {
  readonly label: string
  readonly current?: boolean
  readonly pressed?: boolean
  readonly disabled?: boolean
  readonly onClick: () => void
  readonly children: ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-current={current ? 'page' : undefined}
            aria-pressed={pressed}
            disabled={disabled}
            onClick={onClick}
            className={cn(
              'flex size-10 items-center justify-center rounded-lg text-muted-foreground outline-hidden ring-ring hover:bg-accent hover:text-foreground focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-5',
              (current || pressed === true) && 'bg-accent text-foreground'
            )}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup side="right">{label}</TooltipPopup>
    </Tooltip>
  )
}

function WorkspaceAvatar({
  onOpenLauncher
}: {
  readonly onOpenLauncher: () => void
}): React.JSX.Element {
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)
  const title = useProjectTitle(activeProjectId)
  const running = useActiveWorkspaceBusy()
  const label = title === null ? 'Open a workspace' : `${title} — switch workspace`

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            data-running={running ? '' : undefined}
            onClick={onOpenLauncher}
            className="relative mb-2 flex size-11 items-center justify-center rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-hidden ring-ring hover:opacity-90 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar [&_svg]:size-5"
          />
        }
      >
        {title === null ? <LayoutGridIcon /> : title.slice(0, 1).toUpperCase()}
        {running ? (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-sidebar bg-emerald-500"
          />
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="right">{running ? `${label} (running)` : label}</TooltipPopup>
    </Tooltip>
  )
}

/** A page of the active workspace; disabled while no workspace is active. */
function DestinationButton({
  destination,
  pathname,
  activeProjectId
}: {
  readonly destination: WorkspaceRailDestination
  readonly pathname: string
  readonly activeProjectId: string | null
}): React.JSX.Element {
  const navigate = useNavigate()
  return (
    <RailButton
      label={destination.label}
      current={activeProjectId !== null && destination.isCurrent(pathname)}
      disabled={activeProjectId === null}
      onClick={() => {
        if (activeProjectId !== null) void destination.open(navigate, activeProjectId)
      }}
    >
      <destination.icon />
    </RailButton>
  )
}

/**
 * Shows or hides the workspace's terminals, which live on the Terminal tab of
 * its browser page's right panel: from any other page it opens the browser
 * with the terminals shown.
 */
function TerminalButton({
  pathname,
  activeProjectId
}: {
  readonly pathname: string
  readonly activeProjectId: string | null
}): React.JSX.Element {
  const navigate = useNavigate()
  const onBrowser = isBrowserPage(pathname)
  const terminalsShown = useRightPanelStore(
    (state) =>
      activeProjectId !== null &&
      isRightPanelBottomTabShown(selectProjectRightPanel(state, activeProjectId), 'terminal')
  )
  const { rightWidth } = useShownWorkspaceFit()
  return (
    <RailButton
      label="Terminal"
      pressed={activeProjectId !== null && onBrowser && terminalsShown && rightWidth !== null}
      disabled={activeProjectId === null}
      onClick={() => {
        if (activeProjectId === null) return
        if (onBrowser) {
          toggleTerminals(activeProjectId)
          return
        }
        showTerminals(activeProjectId)
        void BROWSER.open(navigate, activeProjectId)
      }}
    >
      <SquareTerminalIcon />
    </RailButton>
  )
}

/** Shows or hides the Claude agent panel of the active workspace, on any page. */
function AgentButton({
  activeProjectId
}: {
  readonly activeProjectId: string | null
}): React.JSX.Element {
  const open = useAgentPanelStore(
    (state) => activeProjectId !== null && state.openFor === activeProjectId
  )
  const { agentWidth } = useShownWorkspaceFit()
  return (
    <RailButton
      label="Agent"
      pressed={open && agentWidth !== null}
      disabled={activeProjectId === null}
      onClick={() => {
        if (activeProjectId !== null) useAgentPanelStore.getState().toggle(activeProjectId)
      }}
    >
      <BotIcon />
    </RailButton>
  )
}

export function WorkspaceRail({
  onOpenLauncher
}: {
  readonly onOpenLauncher: () => void
}): React.JSX.Element {
  const navigate = useNavigate()
  const pathname = useLocation({ select: (location) => location.pathname })
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)

  return (
    <div className="flex h-dvh shrink-0 flex-col" style={{ width: WORKSPACE_RAIL_WIDTH }}>
      {/* The titlebar runs over the rail: this strip holds the traffic lights. */}
      <div
        aria-hidden="true"
        className={cn(
          'h-[var(--workspace-topbar-height)] shrink-0 bg-background',
          isElectron && 'drag-region'
        )}
      />
      <nav
        aria-label="Workspace"
        className={cn(
          'flex min-h-0 flex-1 flex-col items-center gap-1 border-r bg-sidebar pt-1 pb-3',
          isElectron && 'drag-region'
        )}
      >
        <WorkspaceAvatar onOpenLauncher={onOpenLauncher} />
        <DestinationButton
          destination={BROWSER}
          pathname={pathname}
          activeProjectId={activeProjectId}
        />
        <DestinationButton
          destination={PULL_REQUESTS}
          pathname={pathname}
          activeProjectId={activeProjectId}
        />
        <AgentButton activeProjectId={activeProjectId} />
        <div className="flex-1" />
        <TerminalButton pathname={pathname} activeProjectId={activeProjectId} />
        <DestinationButton
          destination={ENVIRONMENT}
          pathname={pathname}
          activeProjectId={activeProjectId}
        />
        <RailButton
          label="Settings"
          current={pathname === '/settings'}
          onClick={() => void navigate({ to: '/settings' })}
        >
          <SettingsIcon />
        </RailButton>
      </nav>
    </div>
  )
}
