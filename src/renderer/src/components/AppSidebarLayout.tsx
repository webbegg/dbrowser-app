// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// The shell picks its sidebar content through the `sidebar` prop instead of
// switching between the thread and settings sidebars itself. Panel-animation
// settings, environment artwork and server keybinding overrides are not ported.
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode
} from 'react'

import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  resolveShortcutCommand,
  shortcutLabelForCommand
} from '@shared/keybindings'
import { isElectron } from '../lib/env'
import {
  getLocalStorageItem,
  isFiniteNumber,
  removeLocalStorageItem
} from '../hooks/useLocalStorage'
import { cn, isMacPlatform } from '../lib/utils'
import { SidebarBrandWidthProbe } from './sidebar/SidebarChrome'
import { MainAppLocationTracker } from './sidebar/mainAppLocation'
import {
  clampSidebarWidth,
  MAIN_CONTENT_MIN_WIDTH,
  resolveInitialSidebarWidth,
  resolveSidebarMaximumWidth,
  resolveSidebarMinimumWidth,
  SIDEBAR_WIDTH_STORAGE_KEY
} from './sidebarWidth'
import { Sidebar, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar } from './ui/sidebar'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip'

const MACOS_TRAFFIC_LIGHTS_LEFT_INSET = 'var(--desktop-window-controls-inset, 90px)'
const PANEL_ANIMATION_DURATION_MS = 200
const TOGGLE_SIDEBAR_EVENT = 'dbrowser:toggle-sidebar'

// The fullscreen methods are optional so the layout also runs in a plain browser.
type FullscreenBridge = Partial<{
  getWindowFullscreenState: () => boolean
  onWindowFullscreenStateChange: (listener: (fullscreen: boolean) => void) => () => void
}>

function getFullscreenBridge(): FullscreenBridge | undefined {
  return (window as { desktopBridge?: FullscreenBridge }).desktopBridge
}

/**
 * Asks the mounted shell to toggle its sidebar, for callers outside the sidebar
 * provider such as the command palette. Upstream routes the same request from
 * the desktop menu.
 */
export function requestSidebarToggle(): void {
  window.dispatchEvent(new CustomEvent(TOGGLE_SIDEBAR_EVENT))
}

function subscribeToViewportWidth(onChange: () => void): () => void {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

function readViewportWidth(): number {
  return window.innerWidth
}

function readInitialSidebarWidth(): number {
  try {
    return resolveInitialSidebarWidth(
      getLocalStorageItem(SIDEBAR_WIDTH_STORAGE_KEY, isFiniteNumber),
      window.innerWidth
    )
  } catch (error) {
    console.error('Could not read persisted sidebar width.', error)
    return resolveInitialSidebarWidth(null, window.innerWidth)
  }
}

function SidebarControl() {
  const keybindings = DEFAULT_RESOLVED_KEYBINDINGS
  const { toggleSidebar, isMobile, mobileSheetMounted } = useSidebar()
  const shortcutLabel = shortcutLabelForCommand(keybindings, 'sidebar.toggle')

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('[data-keybinding-capture]')
      ) {
        return
      }
      if (resolveShortcutCommand(event, keybindings) !== 'sidebar.toggle') return

      event.preventDefault()
      event.stopPropagation()
      toggleSidebar()
    }

    // Capture before focused editors consume commands such as Mod+B.
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener(TOGGLE_SIDEBAR_EVENT, toggleSidebar)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener(TOGGLE_SIDEBAR_EVENT, toggleSidebar)
    }
  }, [keybindings, toggleSidebar])

  return (
    // The right-side layout controls carry mr-px (border compensation inside
    // the panel), so the trigger mirrors it: both clusters sit one extra pixel
    // off their edge and the titlebar reads symmetric.
    // The sheet owns its trigger until its closing transition unmounts it.
    <div
      className={cn(
        'pointer-events-none fixed left-[var(--workspace-controls-left)] top-[var(--workspace-controls-top)] z-50 ml-px flex h-[var(--workspace-topbar-height)] items-center',
        isMobile && mobileSheetMounted && 'hidden'
      )}
      data-sidebar-control=""
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <SidebarTrigger
              variant="ghost"
              className="pointer-events-auto"
              aria-label="Toggle main sidebar"
            />
          }
        />
        <TooltipPopup side="bottom">
          Toggle main sidebar{shortcutLabel ? ` (${shortcutLabel})` : ''}
        </TooltipPopup>
      </Tooltip>
    </div>
  )
}

// Moves through the app's route history like a browser's back/forward buttons.
function NavigationHistoryShortcuts() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('[data-keybinding-capture]')
      ) {
        return
      }
      const command = resolveShortcutCommand(event, DEFAULT_RESOLVED_KEYBINDINGS)
      if (command !== 'navigation.back' && command !== 'navigation.forward') return

      event.preventDefault()
      event.stopPropagation()
      if (command === 'navigation.back') window.history.back()
      else window.history.forward()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return null
}

export function AppSidebarLayout({
  sidebar,
  sidebarLabel = 'Projects',
  children
}: {
  /** The sidebar's content: header, groups and footer. */
  sidebar: ReactNode
  sidebarLabel?: string
  children: ReactNode
}) {
  const isMacosDesktop = isElectron && isMacPlatform(navigator.platform)
  const [sidebarWidth, setSidebarWidth] = useState(readInitialSidebarWidth)
  // Subscribed rather than read once: the clamp must track live window size,
  // and a clamped drag ends with an unchanged width, which skips the re-render
  // that would otherwise refresh a render-time snapshot.
  const viewportWidth = useSyncExternalStore(subscribeToViewportWidth, readViewportWidth)
  const [brandWidth, setBrandWidth] = useState(0)
  const sidebarMinimumWidth = resolveSidebarMinimumWidth(brandWidth)
  const sidebarMaximumWidth = resolveSidebarMaximumWidth(viewportWidth, sidebarMinimumWidth)
  const resetSidebarWidth = () => {
    try {
      removeLocalStorageItem(SIDEBAR_WIDTH_STORAGE_KEY)
    } catch (error) {
      console.error('Could not clear persisted sidebar width.', error)
    }
    setSidebarWidth(resolveInitialSidebarWidth(null, viewportWidth))
  }
  const [isWindowFullscreen, setIsWindowFullscreen] = useState(() => {
    const getWindowFullscreenState = getFullscreenBridge()?.getWindowFullscreenState
    return isMacosDesktop && typeof getWindowFullscreenState === 'function'
      ? getWindowFullscreenState()
      : false
  })
  const windowControlsInsetStyle = (
    isMacosDesktop && !isWindowFullscreen
      ? { '--workspace-controls-left': MACOS_TRAFFIC_LIGHTS_LEFT_INSET }
      : {}
  ) as CSSProperties
  const sidebarProviderStyle = {
    '--sidebar-width': `${clampSidebarWidth(sidebarWidth, sidebarMinimumWidth, sidebarMaximumWidth)}px`,
    '--panel-animation-duration': `${PANEL_ANIMATION_DURATION_MS}ms`,
    ...windowControlsInsetStyle
  } as CSSProperties

  useEffect(() => {
    if (!isMacosDesktop) return
    const bridge = getFullscreenBridge()
    if (!bridge) return
    const { getWindowFullscreenState, onWindowFullscreenStateChange } = bridge
    if (
      typeof getWindowFullscreenState !== 'function' ||
      typeof onWindowFullscreenStateChange !== 'function'
    ) {
      return
    }

    const unsubscribe = onWindowFullscreenStateChange(setIsWindowFullscreen)
    setIsWindowFullscreen(getWindowFullscreenState())
    return unsubscribe
  }, [isMacosDesktop])

  return (
    <SidebarProvider
      className="h-dvh! min-h-0!"
      data-panel-animations="true"
      defaultOpen
      style={sidebarProviderStyle}
    >
      <SidebarBrandWidthProbe onWidthChange={setBrandWidth} />
      <Sidebar
        side="left"
        collapsible="offcanvas"
        data-app-sidebar=""
        role="navigation"
        aria-label={sidebarLabel}
        resizable={{
          maxWidth: sidebarMaximumWidth,
          minWidth: sidebarMinimumWidth,
          shouldAcceptWidth: ({ currentWidth, nextWidth, wrapper }) =>
            nextWidth <= currentWidth || wrapper.clientWidth - nextWidth >= MAIN_CONTENT_MIN_WIDTH,
          storageKey: SIDEBAR_WIDTH_STORAGE_KEY,
          onResize: setSidebarWidth
        }}
        // The narrow-window sidebar is a sheet, portaled outside the provider's styles.
        style={windowControlsInsetStyle}
      >
        {sidebar}
        <SidebarRail onDoubleClick={resetSidebarWidth} />
      </Sidebar>
      {children}
      <SidebarControl />
      <NavigationHistoryShortcuts />
      <MainAppLocationTracker />
    </SidebarProvider>
  )
}
