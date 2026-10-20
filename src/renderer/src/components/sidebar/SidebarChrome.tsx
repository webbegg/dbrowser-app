// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// Environment artwork, update pills, the usage page and the undo notice are not
// ported; the brand is dbrowser's text wordmark.
import { ArrowLeftIcon, GitPullRequestArrowIcon, SettingsIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { memo, useCallback } from 'react'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'

import { cn } from '../../lib/utils'
import { observeResize } from '../../lib/observeResize'
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar
} from '../ui/sidebar'
import { Tooltip, TooltipPopup, TooltipTrigger } from '../ui/tooltip'
import { isSidebarUtilityPage, useNavigateToMainApp } from './mainAppLocation'

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron
}: {
  isElectron: boolean
}) {
  return (
    // The titlebar row, not a padded SidebarHeader: it aligns to the window controls.
    <div
      className={cn(
        'relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 pr-3',
        isElectron && 'drag-region'
      )}
    >
      {/* Match the fixed control's inset and border compensation inside the sheet's safe area. */}
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] z-10 ml-[calc(var(--workspace-controls-left)+1px-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger
          variant="ghost"
          className="relative top-auto translate-y-0"
          aria-label="Toggle main sidebar"
        />
      </div>
      {/* The padding keeps the brand's focus ring inside the clip. */}
      <div className="relative z-10 flex h-8 min-w-0 flex-1 flex-wrap content-start items-center gap-x-2 overflow-hidden py-0.5">
        <SidebarBrand />
      </div>
    </div>
  )
})

// Measures the brand at its titlebar inset, plus the header's right padding and the
// sidebar border, so the sidebar minimum follows font size, zoom and macOS window controls.
export function SidebarBrandWidthProbe({
  onWidthChange
}: {
  onWidthChange: (width: number) => void
}) {
  const observeWidth = useCallback(
    (probe: HTMLDivElement) => {
      return observeResize(probe, ([entry]) => {
        if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth)
      })
    },
    [onWidthChange]
  )

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-3"
      ref={observeWidth}
    >
      <div className="ml-[var(--workspace-titlebar-content-left)] flex">
        <SidebarBrandMark />
      </div>
    </div>
  )
}

function SidebarBrand() {
  return (
    <Link
      aria-label="Go to projects"
      className="relative z-10 ml-[var(--workspace-titlebar-content-left)] hidden h-7 w-fit min-w-0 shrink-0 items-center overflow-hidden rounded-md text-foreground outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset md:flex"
      to="/"
    >
      <SidebarBrandMark />
    </Link>
  )
}

function SidebarBrandMark() {
  return (
    // Center the visible capitals, without the font's ascender/descender space.
    // Padding keeps ascenders and round-letter overshoot inside the truncation clip.
    <span className="inline-flex min-w-0 items-baseline gap-1 text-sm font-medium tracking-tight">
      <span className="truncate [text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-1">
        dbrowser
      </span>
    </span>
  )
}

function SidebarUtilityItem({
  icon,
  label,
  onClick
}: {
  icon: ReactNode
  label: string
  onClick: () => void
}) {
  return (
    <SidebarMenuItem className="shrink-0">
      <Tooltip>
        <TooltipTrigger
          render={
            <SidebarMenuButton aria-label={label} onClick={onClick} size="icon">
              {icon}
            </SidebarMenuButton>
          }
        />
        <TooltipPopup side="top">{label}</TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  )
}

export const SidebarUtilityMenu = memo(function SidebarUtilityMenu() {
  const navigate = useNavigate()
  const navigateToMainApp = useNavigateToMainApp()
  const { isMobile, setOpenMobile } = useSidebar()
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname)
  })
  const closeMobileSidebar = useCallback(() => {
    if (isMobile) {
      setOpenMobile(false)
    }
  }, [isMobile, setOpenMobile])
  const handlePullRequestsClick = useCallback(() => {
    closeMobileSidebar()
    void navigate({ to: '/pull-requests' })
  }, [closeMobileSidebar, navigate])
  const handleSettingsClick = useCallback(() => {
    closeMobileSidebar()
    void navigate({ to: '/settings' })
  }, [closeMobileSidebar, navigate])

  const handleBackClick = useCallback(() => {
    closeMobileSidebar()
    void navigateToMainApp()
  }, [closeMobileSidebar, navigateToMainApp])

  return (
    <SidebarMenu className="flex-row items-center">
      {isOnUtilityPage ? (
        <SidebarMenuItem className="min-w-0 flex-1">
          <SidebarMenuButton onClick={handleBackClick}>
            <ArrowLeftIcon />
            <span>Back</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : (
        <>
          <SidebarUtilityItem
            icon={<SettingsIcon />}
            label="Settings"
            onClick={handleSettingsClick}
          />
          <SidebarUtilityItem
            icon={<GitPullRequestArrowIcon />}
            label="Pull Requests"
            onClick={handlePullRequestsClick}
          />
        </>
      )}
    </SidebarMenu>
  )
})

export const SidebarChromeFooter = memo(function SidebarChromeFooter() {
  return (
    <SidebarFooter>
      <SidebarUtilityMenu />
    </SidebarFooter>
  )
})
