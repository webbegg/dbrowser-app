/**
 * The slim icon rail beside every page: the active workspace's avatar (it
 * opens the launcher; a green dot while the workspace runs something), then
 * the workspace's own pages, and Settings at the bottom. The workspace pages
 * are disabled while no workspace is active; Settings never is.
 *
 * The rail clears the macOS traffic lights by starting below the titlebar,
 * and its empty space drags the window.
 */
import { useLocation, useNavigate, type UseNavigateResult } from '@tanstack/react-router'
import {
  GitPullRequestArrowIcon,
  GlobeIcon,
  KeyRoundIcon,
  LayoutGridIcon,
  SettingsIcon,
  type LucideIcon
} from 'lucide-react'
import type { ReactNode } from 'react'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { useActiveWorkspaceRunning } from '@renderer/hooks/useActiveWorkspaceRunning'
import { isElectron } from '@renderer/lib/env'
import { cn } from '@renderer/lib/utils'
import { useProjectsStore } from '@renderer/projectsStore'

const WORKSPACE_RAIL_WIDTH = 76

type Navigate = UseNavigateResult<string>

/** A page of the active workspace, reached from the rail. */
interface WorkspaceRailDestination {
  readonly label: string
  readonly icon: LucideIcon
  readonly isCurrent: (pathname: string) => boolean
  readonly open: (navigate: Navigate, projectId: string) => Promise<void>
}

/** The active workspace's pages, top to bottom. */
const WORKSPACE_RAIL_DESTINATIONS: readonly WorkspaceRailDestination[] = [
  {
    label: 'Browser',
    icon: GlobeIcon,
    isCurrent: (pathname) => pathname.startsWith('/projects/'),
    open: (navigate, projectId) => navigate({ to: '/projects/$projectId', params: { projectId } })
  },
  {
    label: 'Pull requests',
    icon: GitPullRequestArrowIcon,
    isCurrent: (pathname) => pathname === '/pull-requests',
    open: (navigate) => navigate({ to: '/pull-requests' })
  },
  {
    label: 'Environment',
    icon: KeyRoundIcon,
    isCurrent: (pathname) => pathname === '/environment',
    open: (navigate) => navigate({ to: '/environment' })
  }
]

function RailButton({
  label,
  current = false,
  disabled = false,
  onClick,
  children
}: {
  readonly label: string
  readonly current?: boolean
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
            disabled={disabled}
            onClick={onClick}
            className={cn(
              'flex size-10 items-center justify-center rounded-lg text-muted-foreground outline-hidden ring-ring hover:bg-accent hover:text-foreground focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-5',
              current && 'bg-accent text-foreground'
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
  const title = useProjectsStore((state) =>
    activeProjectId === null
      ? null
      : (state.projects?.find((project) => project.id === activeProjectId)?.title ?? null)
  )
  const running = useActiveWorkspaceRunning()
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

export function WorkspaceRail({
  onOpenLauncher
}: {
  readonly onOpenLauncher: () => void
}): React.JSX.Element {
  const navigate = useNavigate()
  const pathname = useLocation({ select: (location) => location.pathname })
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)

  return (
    <nav
      aria-label="Workspace"
      className={cn(
        'flex h-dvh shrink-0 flex-col items-center gap-1 border-r bg-sidebar pb-3',
        isElectron && 'drag-region'
      )}
      style={{
        width: WORKSPACE_RAIL_WIDTH,
        paddingTop: 'calc(var(--workspace-topbar-height) + 4px)'
      }}
    >
      <WorkspaceAvatar onOpenLauncher={onOpenLauncher} />
      {WORKSPACE_RAIL_DESTINATIONS.map((destination) => (
        <RailButton
          key={destination.label}
          label={destination.label}
          current={activeProjectId !== null && destination.isCurrent(pathname)}
          disabled={activeProjectId === null}
          onClick={() => {
            if (activeProjectId !== null) void destination.open(navigate, activeProjectId)
          }}
        >
          <destination.icon />
        </RailButton>
      ))}
      <div className="flex-1" />
      <RailButton
        label="Settings"
        current={pathname === '/settings'}
        onClick={() => void navigate({ to: '/settings' })}
      >
        <SettingsIcon />
      </RailButton>
    </nav>
  )
}
