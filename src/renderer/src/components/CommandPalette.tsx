// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The global command palette. It wraps the app shell, opens from the keyboard
 * (`mod+k`) or the palette bus, and shows a stack of views: the root actions
 * and submenus such as the add-project "Sources" view. Backspace on an empty
 * query, or the back arrow, pops a view.
 *
 * Built on the upstream palette's chrome, view model and keyboard handling;
 * its thread, file, browse and clone flows are not part of this shell.
 */
import { useNavigate } from '@tanstack/react-router'
import { ArrowLeftIcon } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode
} from 'react'

import { DEFAULT_RESOLVED_KEYBINDINGS, resolveShortcutCommand } from '@shared/keybindings'
import { onOpenCommandPalette } from '@renderer/commandPaletteBus'
import { useTheme } from '@renderer/hooks/useTheme'
import { useRightPanelStore } from '@renderer/rightPanelStore'
import { requestSidebarToggle } from './AppSidebarLayout'
import { CommandPaletteContent } from './CommandPaletteContent'
import {
  buildRootGroups,
  filterCommandPaletteGroups,
  findHighlightedCommandPaletteItem,
  getCommandPaletteInputPlaceholder,
  getCommandPaletteMode,
  reduceCommandPaletteUiState,
  type CommandPaletteActionItem,
  type CommandPaletteOpenIntent,
  type CommandPaletteSubmenuItem,
  type CommandPaletteView
} from './CommandPalette.logic'
import { buildRootActionItems, type RootActionHandlers } from './CommandPalette.items'
import { CommandPaletteResults } from './CommandPaletteResults'
import { CommandDialog, CommandDialogPopup } from './ui/command'
import { toastManager } from './ui/toast'

type BaseUIKeyboardEvent = ReactKeyboardEvent<HTMLInputElement> & {
  preventBaseUIHandler?: () => void
}

/** Remounts the palette body when a new open intent arrives, so it starts on that intent's view. */
function openIntentKey(openIntent: CommandPaletteOpenIntent | null): string {
  if (openIntent === null) return 'none'
  return openIntent.kind === 'search' ? `search:${openIntent.query}` : openIntent.kind
}

export function CommandPalette({ children }: { children: ReactNode }): React.JSX.Element {
  const [state, dispatch] = useReducer(reduceCommandPaletteUiState, {
    open: false,
    openIntent: null
  })
  const setOpen = useCallback((open: boolean) => dispatch({ _tag: 'SetOpen', open }), [])

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.defaultPrevented) return
      if (resolveShortcutCommand(event, DEFAULT_RESOLVED_KEYBINDINGS) !== 'commandPalette.toggle') {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      dispatch({ _tag: 'Toggle' })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(
    () =>
      onOpenCommandPalette((detail) => {
        if (detail.open === 'add-project') {
          dispatch({ _tag: 'OpenAddProject' })
        } else if (detail.query !== undefined) {
          dispatch({ _tag: 'OpenSearch', query: detail.query })
        } else {
          dispatch({ _tag: 'SetOpen', open: true })
        }
      }),
    []
  )

  return (
    <CommandDialog open={state.open} onOpenChange={setOpen}>
      {/* Block background focus calls for the entire time the palette is open. */}
      <div className="contents" inert={state.open}>
        {children}
      </div>
      <CommandDialogPopup
        aria-label="Command palette"
        className="overflow-hidden"
        data-command-palette="true"
        data-testid="command-palette"
        onBackdropPointerDown={() => {
          setOpen(false)
        }}
      >
        <OpenCommandPaletteDialog
          key={openIntentKey(state.openIntent)}
          openIntent={state.openIntent}
          setOpen={setOpen}
        />
      </CommandDialogPopup>
    </CommandDialog>
  )
}

function OpenCommandPaletteDialog(props: {
  readonly openIntent: CommandPaletteOpenIntent | null
  readonly setOpen: (open: boolean) => void
}): React.JSX.Element {
  const { openIntent, setOpen } = props
  const navigate = useNavigate()
  const { appearanceMode, setAppearanceMode } = useTheme()
  const toggleRightPanel = useRightPanelStore((store) => store.toggleVisibility)

  const handlers = useMemo<RootActionHandlers>(
    () => ({
      addProject: {
        onSetupProvider: () => {
          setOpen(false)
          void navigate({ to: '/settings' })
        }
      },
      goToPullRequests: () => navigate({ to: '/pull-requests' }),
      openSettings: () => navigate({ to: '/settings' }),
      toggleSidebar: requestSidebarToggle,
      toggleRightPanel,
      appearanceMode,
      setAppearanceMode: (mode) => {
        setAppearanceMode(mode)
      },
      ...(import.meta.env.DEV ? { openDesignSystem: () => navigate({ to: '/design-system' }) } : {})
    }),
    [appearanceMode, navigate, setAppearanceMode, setOpen, toggleRightPanel]
  )
  const rootActionItems = useMemo(() => buildRootActionItems(handlers), [handlers])
  const rootGroups = useMemo(
    () => buildRootGroups({ actionItems: rootActionItems, projectItems: [] }),
    [rootActionItems]
  )

  const [viewStack, setViewStack] = useState<CommandPaletteView[]>(() => {
    if (openIntent?.kind !== 'add-project') return []
    const addProject = rootActionItems.find((item) => item.value === 'action:add-project')
    return addProject?.kind === 'submenu'
      ? [{ addonIcon: addProject.addonIcon, groups: addProject.groups }]
      : []
  })
  const [query, setQuery] = useState(openIntent?.kind === 'search' ? openIntent.query : '')
  const [highlightedItemValue, setHighlightedItemValue] = useState<string | null>(null)

  const currentView = viewStack.at(-1) ?? null
  const mode = getCommandPaletteMode({ currentView })
  const isSubmenu = mode === 'submenu'
  const isActionsOnly = query.startsWith('>')
  const displayedGroups = filterCommandPaletteGroups({
    activeGroups: currentView?.groups ?? rootGroups,
    query,
    isInSubmenu: isSubmenu,
    projectSearchItems: []
  })

  function pushView(item: CommandPaletteSubmenuItem): void {
    setViewStack((previousViews) => [
      ...previousViews,
      {
        addonIcon: item.addonIcon,
        groups: item.groups,
        ...(item.initialQuery ? { initialQuery: item.initialQuery } : {})
      }
    ])
    setHighlightedItemValue(null)
    setQuery(item.initialQuery ?? '')
  }

  function popView(): void {
    setViewStack((previousViews) => previousViews.slice(0, -1))
    setHighlightedItemValue(null)
    setQuery('')
  }

  function handleQueryChange(nextQuery: string, reason: string): void {
    // Pressing a row would otherwise copy its value into the input.
    if (reason === 'item-press') return
    setHighlightedItemValue(null)
    setQuery(nextQuery)
    if (nextQuery === '' && currentView?.initialQuery) {
      popView()
    }
  }

  function executeItem(item: CommandPaletteActionItem | CommandPaletteSubmenuItem): void {
    if (item.disabled) {
      return
    }

    if (item.kind === 'submenu') {
      pushView(item)
      return
    }

    if (!item.keepOpen) {
      setOpen(false)
    }

    void item.run().catch((error: unknown) => {
      toastManager.add({
        type: 'error',
        title: 'Unable to run command',
        description: error instanceof Error ? error.message : 'An unexpected error occurred.'
      })
    })
  }

  function handleKeyDown(event: BaseUIKeyboardEvent): void {
    if (event.key === 'Backspace' && query === '' && isSubmenu) {
      event.preventDefault()
      popView()
      return
    }

    // Base UI ignores navigation keys with modifiers, so these fallbacks do too.
    if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return

    // Run the tracked highlight directly so Base UI does not also select the
    // row and copy its value into the input.
    if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
      const highlightedItem = findHighlightedCommandPaletteItem(
        displayedGroups,
        highlightedItemValue
      )
      if (highlightedItem) {
        event.preventBaseUIHandler?.()
        event.preventDefault()
        event.stopPropagation()
        executeItem(highlightedItem)
      }
    }
  }

  return (
    <CommandPaletteContent
      key={viewStack.length}
      aria-label="Command palette"
      autoHighlight="always"
      footerActionLabel="Select"
      inputProps={{
        placeholder: getCommandPaletteInputPlaceholder(mode),
        ...(isSubmenu
          ? {
              startAddon: (
                <button
                  type="button"
                  className="flex cursor-pointer items-center"
                  aria-label="Back"
                  onClick={popView}
                >
                  <ArrowLeftIcon />
                </button>
              )
            }
          : {}),
        onKeyDown: handleKeyDown
      }}
      mode="none"
      onItemHighlighted={(value) => {
        setHighlightedItemValue(typeof value === 'string' ? value : null)
      }}
      onValueChange={(value, eventDetails) => handleQueryChange(value, eventDetails.reason)}
      showBackHint={isSubmenu}
      value={query}
    >
      <CommandPaletteResults
        groups={displayedGroups}
        highlightedItemValue={highlightedItemValue}
        isActionsOnly={isActionsOnly}
        keybindings={DEFAULT_RESOLVED_KEYBINDINGS}
        onExecuteItem={executeItem}
      />
    </CommandPaletteContent>
  )
}
