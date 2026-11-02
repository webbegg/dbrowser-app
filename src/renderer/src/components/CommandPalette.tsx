// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The global command palette. It wraps the app shell, opens from the keyboard
 * (`mod+k`) or the palette bus, and shows a stack of views: the root actions
 * and submenus such as the add-project "Sources" view. Backspace on an empty
 * query, or the back arrow, pops a view.
 *
 * Typing a path (`~/`, `/`, `./`) switches the input into the upstream folder
 * browser: the "Directories" group lists the typed directory's children,
 * fuzzy-ranked by the typed leaf (with `..` after them while no leaf is
 * typed). The best match is highlighted; Enter opens the highlighted row,
 * Cmd/Ctrl+Enter adds the highlighted folder (or the typed path) as a
 * project (dbrowser change: fuzzy ranking and these keys replace upstream's
 * prefix filter and Enter-adds), and "Open in Finder" adds a folder picked
 * natively. The Local folder source opens it on `~/`; a typed folder that
 * does not exist is an error, never created.
 *
 * The New project source turns the input into a name field, then (dbrowser
 * change: the location is asked every time) reuses the folder browser to pick
 * the parent folder, where Cmd/Ctrl+Enter creates the Git repository.
 *
 * The Git URL source turns the input into a clone URL field (with a preview of
 * the normalized URL and the folder git creates), then reuses the same parent
 * folder browser; Cmd/Ctrl+Enter or "Clone here" starts the clone in the main
 * process and closes the palette, and the clone toast shows its progress.
 *
 * Built on the upstream palette's chrome, view model and keyboard handling;
 * its thread, file and content-search flows are not part of this shell.
 */
import { useNavigate, useParams } from '@tanstack/react-router'
import {
  ArrowLeftIcon,
  CornerLeftUpIcon,
  FolderGit2Icon,
  FolderIcon,
  FolderPlusIcon,
  LinkIcon
} from 'lucide-react'
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode
} from 'react'

import type { DesktopBridge, FilesystemBrowseInput, Project } from '@shared/contracts'
import {
  createBrowseNavigationCoordinator,
  filterFilesystemBrowseEntries,
  getFilesystemBrowsePath
} from '@shared/filesystemBrowse'
import { DEFAULT_RESOLVED_KEYBINDINGS, resolveShortcutCommand } from '@shared/keybindings'
import {
  appendBrowsePathSegment,
  getBrowseDirectoryPath,
  isExplicitRelativeProjectPath
} from '@shared/projectPaths'
import { useCloneStore } from '@renderer/cloneStore'
import { onOpenCommandPalette } from '@renderer/commandPaletteBus'
import { useOpenWorkspace } from '@renderer/hooks/useOpenWorkspace'
import { useTheme } from '@renderer/hooks/useTheme'
import { getLocalFileManagerName, isMacPlatform } from '@renderer/lib/utils'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { ipcErrorMessage, useProjectsStore } from '@renderer/projectsStore'
import { useRightPanelStore } from '@renderer/rightPanelStore'
import { rightPanelProjectId } from '@renderer/rightPanelStore.logic'
import { CommandPaletteContent } from './CommandPaletteContent'
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  browseInputEndPaddingClass,
  buildBrowseGroups,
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
import {
  RECENT_PROJECT_LIMIT,
  buildProjectItems,
  buildRootActionItems,
  type RootActionHandlers
} from './CommandPalette.items'
import { CommandPaletteResults } from './CommandPaletteResults'
import {
  createFilesystemBrowseCache,
  useFilesystemBrowse
} from './addProject/filesystemBrowseCache'
import {
  checkAddProjectPath,
  getAddProjectInitialQuery,
  getBrowseSubmitState,
  getFileManagerInitialPath,
  BROWSE_UP_VALUE,
  browseEntryValue,
  resolveAddProjectPath,
  resolveBrowseAddPath,
  resolveBrowseHighlightedRow,
  resolveLocalFolderKeyAction,
  type LocalFolderKeyAction
} from './addProject/localFolderBrowse.logic'
import {
  NEW_PROJECT_CREATE_LABEL,
  NEW_PROJECT_DEFAULT_PARENT_QUERY,
  NEW_PROJECT_NAME_PLACEHOLDER,
  backFromNewProjectLocation,
  chooseNewProjectParentQuery,
  continueNewProject,
  getNewProjectLocationPreview,
  getNewProjectNameState,
  newProjectWarningTitle,
  resolveNewProjectKeyAction,
  type NewProjectFlow,
  type NewProjectKeyAction
} from './addProject/newProject.logic'
import {
  GIT_URL_CLONE_LABEL,
  GIT_URL_PLACEHOLDER,
  backFromGitUrlDestination,
  continueGitUrl,
  getGitUrlDestinationPreview,
  getGitUrlInputState,
  resolveGitUrlKeyAction,
  type GitUrlFlow,
  type GitUrlKeyAction
} from './addProject/gitUrl.logic'
import { Button } from './ui/button'
import { CommandDialog, CommandDialogPopup, CommandFooterAction } from './ui/command'
import { Kbd, KbdGroup } from './ui/kbd'
import { toastManager } from './ui/toast'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip'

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

type BrowseBridge = Pick<DesktopBridge, 'browseFilesystem' | 'pickFolder'>

function readBrowseBridge(): Partial<BrowseBridge> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

const NO_PROJECTS: ReadonlyArray<Project> = []

function OpenCommandPaletteDialog(props: {
  readonly openIntent: CommandPaletteOpenIntent | null
  readonly setOpen: (open: boolean) => void
}): React.JSX.Element {
  const { openIntent, setOpen } = props
  const navigate = useNavigate()
  const { appearanceMode, setAppearanceMode } = useTheme()
  const toggleProjectRightPanel = useRightPanelStore((store) => store.toggle)
  const openProjectRightPanel = useRightPanelStore((store) => store.openBottomTab)
  const projects = useProjectsStore((state) => state.projects) ?? NO_PROJECTS
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)
  const addProjectToList = useProjectsStore((state) => state.addProject)
  const createNewProjectInList = useProjectsStore((state) => state.createNewProject)
  const startClone = useCloneStore((state) => state.start)
  const currentProjectId = useParams({
    strict: false,
    select: (params) => params.projectId ?? null
  })
  // Relative paths (`./`, `../`) resolve against the project being viewed.
  const currentProjectCwd =
    projects.find((project) => project.id === currentProjectId)?.workspaceRoot ?? null
  // The right panel belongs to the active workspace's page; elsewhere the action does nothing.
  const panelProjectId = rightPanelProjectId(currentProjectId, projects, activeProjectId)
  const toggleRightPanel = useCallback(() => {
    if (panelProjectId !== null) toggleProjectRightPanel(panelProjectId)
  }, [panelProjectId, toggleProjectRightPanel])
  const openConsole = useCallback(() => {
    if (panelProjectId !== null) openProjectRightPanel(panelProjectId, 'console')
  }, [openProjectRightPanel, panelProjectId])
  const openNetwork = useCallback(() => {
    if (panelProjectId !== null) openProjectRightPanel(panelProjectId, 'network')
  }, [openProjectRightPanel, panelProjectId])
  const platform = navigator.platform
  const useMetaForMod = isMacPlatform(platform)

  const [bridge] = useState(readBrowseBridge)
  const canBrowseFilesystem = bridge?.browseFilesystem !== undefined
  const [browseCache] = useState(() =>
    createFilesystemBrowseCache((input) => {
      if (!bridge?.browseFilesystem) {
        return Promise.reject(new Error('Folder browsing needs the desktop app.'))
      }
      return bridge.browseFilesystem(input)
    })
  )
  const [browseNavigation] = useState(createBrowseNavigationCoordinator)
  const [browseGeneration, setBrowseGeneration] = useState(0)
  const [isPickingProjectFolder, setIsPickingProjectFolder] = useState(false)

  const [viewStack, setViewStack] = useState<CommandPaletteView[]>([])
  // The New project steps, while its view is on top of the stack.
  const [newProjectFlow, setNewProjectFlow] = useState<NewProjectFlow | null>(null)
  const [isCreatingNewProject, setIsCreatingNewProject] = useState(false)
  const newProjectSubmittingRef = useRef(false)
  // The Git URL steps, while its view is on top of the stack.
  const [gitUrlFlow, setGitUrlFlow] = useState<GitUrlFlow | null>(null)
  const [isStartingClone, setIsStartingClone] = useState(false)
  const cloneSubmittingRef = useRef(false)
  // Why the last "Clone here" was refused (destination not empty, ...), shown inline.
  const [cloneError, setCloneError] = useState<string | null>(null)
  const [query, setQuery] = useState(openIntent?.kind === 'search' ? openIntent.query : '')
  const [highlightedItemValue, setHighlightedItemValue] = useState<string | null>(null)

  useEffect(
    () => () => {
      browseNavigation.invalidate()
    },
    [browseNavigation]
  )

  const browseInputFor = useCallback(
    (partialPath: string): FilesystemBrowseInput =>
      currentProjectCwd ? { partialPath, cwd: currentProjectCwd } : { partialPath },
    [currentProjectCwd]
  )
  const prefetchBrowsePath = useCallback(
    (partialPath: string): Promise<void> => browseCache.load(browseInputFor(partialPath)),
    [browseCache, browseInputFor]
  )

  const pushPaletteView = useCallback(
    (view: CommandPaletteView): void => {
      browseNavigation.invalidate()
      setViewStack((previousViews) => [
        ...previousViews,
        {
          addonIcon: view.addonIcon,
          groups: view.groups,
          ...(view.initialQuery ? { initialQuery: view.initialQuery } : {})
        }
      ])
      setHighlightedItemValue(null)
      setQuery(view.initialQuery ?? '')
    },
    // The compiler lint infers the highlight setter as a dependency here.
    [browseNavigation, setHighlightedItemValue]
  )

  // The Local folder source: a view whose query starts as the base directory,
  // pushed once that directory's listing is in, so it never opens empty.
  const startAddProjectBrowse = useCallback(async (): Promise<void> => {
    const initialQuery = getAddProjectInitialQuery()
    const initialBrowsePath = getBrowseDirectoryPath(initialQuery)
    await browseNavigation.run(
      () =>
        initialBrowsePath.length > 0 ? prefetchBrowsePath(initialBrowsePath) : Promise.resolve(),
      () => {
        pushPaletteView({
          addonIcon: <FolderPlusIcon className={ADDON_ICON_CLASS} />,
          groups: [],
          initialQuery
        })
      }
    )
  }, [browseNavigation, prefetchBrowsePath, pushPaletteView])

  // The New project source: the input becomes a name field (step 1).
  const startNewProject = useCallback((): void => {
    setNewProjectFlow({ step: 'name' })
    pushPaletteView({
      addonIcon: <FolderGit2Icon className={ADDON_ICON_CLASS} />,
      groups: []
    })
  }, [pushPaletteView])

  // The Git URL source: the input becomes a clone URL field (step 1).
  const startGitUrl = useCallback((): void => {
    setGitUrlFlow({ step: 'url' })
    setCloneError(null)
    pushPaletteView({
      addonIcon: <LinkIcon className={ADDON_ICON_CLASS} />,
      groups: []
    })
  }, [pushPaletteView])

  // Opening a project switches the active workspace to it first.
  const openWorkspace = useOpenWorkspace()
  const openProject = useCallback(
    async (project: Pick<Project, 'id'>): Promise<void> => {
      await openWorkspace(project.id)
    },
    [openWorkspace]
  )

  const handlers = useMemo<RootActionHandlers>(
    () => ({
      addProject: {
        ...(canBrowseFilesystem
          ? {
              onNewProject: startNewProject,
              onLocalFolder: startAddProjectBrowse,
              onGitUrl: startGitUrl
            }
          : {}),
        onSetupProvider: () => {
          setOpen(false)
          void navigate({ to: '/settings' })
        }
      },
      goToPullRequests: () => navigate({ to: '/pull-requests' }),
      openSettings: () => navigate({ to: '/settings' }),
      toggleRightPanel,
      openConsole,
      openNetwork,
      appearanceMode,
      setAppearanceMode: (mode) => {
        setAppearanceMode(mode)
      },
      ...(import.meta.env.DEV ? { openDesignSystem: () => navigate({ to: '/design-system' }) } : {})
    }),
    [
      appearanceMode,
      canBrowseFilesystem,
      navigate,
      setAppearanceMode,
      setOpen,
      startAddProjectBrowse,
      startGitUrl,
      startNewProject,
      toggleRightPanel,
      openConsole,
      openNetwork
    ]
  )
  const rootActionItems = useMemo(() => buildRootActionItems(handlers), [handlers])
  const projectSearchItems = useMemo(
    () => buildProjectItems(projects, { onOpenProject: openProject, currentProjectId }),
    [currentProjectId, openProject, projects]
  )
  const rootGroups = useMemo(
    () =>
      buildRootGroups({
        actionItems: rootActionItems,
        projectItems: projectSearchItems.slice(0, RECENT_PROJECT_LIMIT)
      }),
    [projectSearchItems, rootActionItems]
  )

  // The add-project intent starts on the Sources view (set during render, once,
  // because the view's items need the handlers defined above).
  const [pendingAddProjectIntent, setPendingAddProjectIntent] = useState(
    openIntent?.kind === 'add-project'
  )
  if (pendingAddProjectIntent) {
    setPendingAddProjectIntent(false)
    const addProject = rootActionItems.find((item) => item.value === 'action:add-project')
    if (addProject?.kind === 'submenu') {
      setViewStack([{ addonIcon: addProject.addonIcon, groups: addProject.groups }])
    }
  }

  const currentView = viewStack.at(-1) ?? null
  const browsePath = useMemo(
    () => getFilesystemBrowsePath(query, platform, canBrowseFilesystem),
    [canBrowseFilesystem, platform, query]
  )
  const isNewProjectNameStep = newProjectFlow?.step === 'name'
  const isNewProjectLocationStep = newProjectFlow?.step === 'location'
  const isGitUrlStep = gitUrlFlow?.step === 'url'
  const isGitUrlDestinationStep = gitUrlFlow?.step === 'destination'
  // A project name or a clone URL that looks like a path ("~/x") is still just text.
  const isTextStep = isNewProjectNameStep || isGitUrlStep
  // New project and Git URL pick a parent folder with the folder browser.
  const isParentFolderStep = isNewProjectLocationStep || isGitUrlDestinationStep
  const isBrowsing = !isTextStep && browsePath.isBrowsing
  const mode = getCommandPaletteMode({ currentView, isBrowsing })
  const isSubmenu = mode === 'submenu' || mode === 'submenu-browse'
  const isActionsOnly = query.startsWith('>')

  const relativePathNeedsActiveProject =
    isExplicitRelativeProjectPath(query.trim()) && currentProjectCwd === null
  const hasBrowseTarget =
    isBrowsing && browsePath.directoryPath.length > 0 && !relativePathNeedsActiveProject
  const browse = useFilesystemBrowse(
    browseCache,
    hasBrowseTarget
      ? currentProjectCwd
        ? { partialPath: browsePath.directoryPath, cwd: currentProjectCwd }
        : { partialPath: browsePath.directoryPath }
      : null
  )
  const browseResult = browse.result
  const isBrowsePending = hasBrowseTarget && browse.isPending
  const {
    visibleEntries: visibleBrowseEntries,
    exactEntry: exactBrowseEntry,
    matchPositions: browseMatchPositions
  } = useMemo(
    () => filterFilesystemBrowseEntries(browseResult?.entries ?? [], browsePath.filterQuery),
    [browsePath.filterQuery, browseResult]
  )

  function popView(): void {
    browseNavigation.invalidate()
    setNewProjectFlow(null)
    setGitUrlFlow(null)
    setCloneError(null)
    setViewStack((previousViews) => previousViews.slice(0, -1))
    setHighlightedItemValue(null)
    setQuery('')
  }

  /** New project, location step → name step, with the name back in the input. */
  function backToNewProjectName(): void {
    if (newProjectFlow?.step !== 'location') return
    const transition = backFromNewProjectLocation(newProjectFlow)
    browseNavigation.invalidate()
    setNewProjectFlow(transition.flow)
    setHighlightedItemValue(null)
    setQuery(transition.query)
  }

  /** Git URL, destination step → URL step, with the typed URL back in the input. */
  function backToGitUrl(): void {
    if (gitUrlFlow?.step !== 'destination') return
    const transition = backFromGitUrlDestination(gitUrlFlow)
    browseNavigation.invalidate()
    setGitUrlFlow(transition.flow)
    setCloneError(null)
    setHighlightedItemValue(null)
    setQuery(transition.query)
  }

  function handleQueryChange(nextQuery: string, reason: string): void {
    // Pressing a row would otherwise copy its value into the input.
    if (reason === 'item-press') return
    browseNavigation.invalidate()
    setHighlightedItemValue(null)
    setCloneError(null)
    if (nextQuery === '' && isNewProjectLocationStep) {
      backToNewProjectName()
      return
    }
    if (nextQuery === '' && isGitUrlDestinationStep) {
      backToGitUrl()
      return
    }
    setQuery(nextQuery)
    if (nextQuery === '' && currentView?.initialQuery) {
      popView()
    }
  }

  /** Where the parent folder step starts: `~/projects/` (listed first), or `~/`. */
  async function loadDefaultParentQuery(): Promise<string> {
    const defaultDirectory = getBrowseDirectoryPath(NEW_PROJECT_DEFAULT_PARENT_QUERY)
    await prefetchBrowsePath(defaultDirectory)
    const listed = browseCache.read(browseInputFor(defaultDirectory))?.status === 'success'
    const parentQuery = chooseNewProjectParentQuery(listed)
    if (!listed) await prefetchBrowsePath(getBrowseDirectoryPath(parentQuery))
    return parentQuery
  }

  /** New project, name step → location step, browsing `~/projects/` (or `~/`). */
  async function continueToNewProjectLocation(): Promise<void> {
    if (newProjectFlow?.step !== 'name') return
    let parentQuery = NEW_PROJECT_DEFAULT_PARENT_QUERY
    await browseNavigation.run(
      async () => {
        parentQuery = await loadDefaultParentQuery()
      },
      () => {
        const transition = continueNewProject(newProjectFlow, query, parentQuery)
        if (transition === null) return
        setNewProjectFlow(transition.flow)
        setHighlightedItemValue(null)
        setQuery(transition.query)
        setBrowseGeneration((generation) => generation + 1)
      }
    )
  }

  /** Git URL, URL step → destination step, browsing `~/projects/` (or `~/`). */
  async function continueToGitUrlDestination(): Promise<void> {
    if (gitUrlFlow?.step !== 'url') return
    let parentQuery = NEW_PROJECT_DEFAULT_PARENT_QUERY
    await browseNavigation.run(
      async () => {
        parentQuery = await loadDefaultParentQuery()
      },
      () => {
        const transition = continueGitUrl(gitUrlFlow, query, parentQuery)
        if (transition === null) return
        setGitUrlFlow(transition.flow)
        setCloneError(null)
        setHighlightedItemValue(null)
        setQuery(transition.query)
        setBrowseGeneration((generation) => generation + 1)
      }
    )
  }

  /** Starts the clone into `<parent>/<repo>`; a refusal stays inline, progress goes to a toast. */
  async function handleStartClone(rawParentPath: string): Promise<void> {
    if (gitUrlFlow?.step !== 'destination' || cloneSubmittingRef.current) return
    const checked = checkAddProjectPath(rawParentPath, { platform, currentProjectCwd })
    if (!checked.ok) {
      if (checked.error) setCloneError(checked.error)
      return
    }
    cloneSubmittingRef.current = true
    setIsStartingClone(true)
    setCloneError(null)
    try {
      await startClone({ remoteUrl: gitUrlFlow.remoteUrl, parentPath: checked.path })
      setOpen(false)
    } catch (cause) {
      setCloneError(ipcErrorMessage(cause))
    } finally {
      cloneSubmittingRef.current = false
      setIsStartingClone(false)
    }
  }

  async function handleCreateNewProject(rawParentPath: string): Promise<void> {
    if (newProjectFlow?.step !== 'location' || newProjectSubmittingRef.current) return
    const checked = checkAddProjectPath(rawParentPath, { platform, currentProjectCwd })
    if (!checked.ok) {
      if (checked.error) {
        toastManager.add({
          type: 'error',
          title: 'Failed to create project',
          description: checked.error
        })
      }
      return
    }
    newProjectSubmittingRef.current = true
    setIsCreatingNewProject(true)
    try {
      const { project, warning } = await createNewProjectInList({
        name: newProjectFlow.name,
        parentPath: checked.path
      })
      if (warning) {
        toastManager.add({
          type: 'warning',
          title: newProjectWarningTitle(warning),
          description: warning.message
        })
      }
      setOpen(false)
      await openProject(project)
    } catch (cause) {
      toastManager.add({
        type: 'error',
        title: 'Failed to create project',
        description: ipcErrorMessage(cause)
      })
    } finally {
      newProjectSubmittingRef.current = false
      setIsCreatingNewProject(false)
    }
  }

  async function handleAddProject(rawPath: string): Promise<void> {
    const checked = checkAddProjectPath(rawPath, { platform, currentProjectCwd })
    if (!checked.ok) {
      if (checked.error) {
        toastManager.add({
          type: 'error',
          title: 'Failed to add project',
          description: checked.error
        })
      }
      return
    }
    try {
      // An existing project for this folder comes back as-is and just opens.
      const { project } = await addProjectToList(checked.path)
      setOpen(false)
      await openProject(project)
    } catch (cause) {
      toastManager.add({
        type: 'error',
        title: 'Failed to add project',
        description: ipcErrorMessage(cause)
      })
    }
  }

  async function browseTo(name: string): Promise<void> {
    const nextQuery = appendBrowsePathSegment(query, name)
    await browseNavigation.run(
      () => prefetchBrowsePath(getBrowseDirectoryPath(nextQuery)),
      () => {
        setHighlightedItemValue(null)
        setQuery(nextQuery)
        setBrowseGeneration((generation) => generation + 1)
      }
    )
  }

  async function browseUp(): Promise<void> {
    const parentPath = browsePath.parentPath
    if (parentPath === null) {
      return
    }
    await browseNavigation.run(
      () => prefetchBrowsePath(parentPath),
      () => {
        setHighlightedItemValue(null)
        setQuery(parentPath)
        setBrowseGeneration((generation) => generation + 1)
      }
    )
  }

  const resolvedAddProjectPath = resolveAddProjectPath({
    query,
    browseParentPath: browseResult?.parentPath ?? null,
    exactEntry: exactBrowseEntry
  })
  const canBrowseUp = !relativePathNeedsActiveProject && browsePath.canBrowseUp
  const hasBrowseFolderRows = !relativePathNeedsActiveProject && visibleBrowseEntries.length > 0
  // The row Enter acts on: the tracked highlight, else the best folder match.
  const highlightedBrowseRow =
    isBrowsing && !relativePathNeedsActiveProject
      ? resolveBrowseHighlightedRow({
          entries: visibleBrowseEntries,
          showsParentEntry: canBrowseUp && browsePath.filterQuery.length === 0,
          highlightedValue: highlightedItemValue
        })
      : null
  const browseAddPath = resolveBrowseAddPath({
    query,
    highlightedRow: highlightedBrowseRow,
    exactEntry: exactBrowseEntry,
    typedPath: resolvedAddProjectPath
  })
  const submitState = getBrowseSubmitState({
    isBrowsing,
    relativePathNeedsActiveProject,
    isBrowsePending,
    query,
    highlightedRowKind: highlightedBrowseRow?.kind ?? null,
    hasBrowseResult: browseResult !== null,
    hasExactEntry: exactBrowseEntry !== null,
    isMac: useMetaForMod
  })

  // Upstream shows the group even when it is empty; dropping an empty
  // Directories group lets the empty-state message below show instead.
  const browseGroups = buildBrowseGroups({
    browseEntries: visibleBrowseEntries,
    browseQuery: query,
    filterQuery: browsePath.filterQuery,
    matchPositions: browseMatchPositions,
    canBrowseUp,
    upIcon: <CornerLeftUpIcon className={ITEM_ICON_CLASS} />,
    directoryIcon: <FolderIcon className={ITEM_ICON_CLASS} />,
    browseUp,
    browseTo
  }).filter((group) => group.items.length > 0)

  const displayedGroups = isNewProjectNameStep
    ? []
    : isBrowsing
      ? relativePathNeedsActiveProject
        ? []
        : browseGroups
      : filterCommandPaletteGroups({
          activeGroups: currentView?.groups ?? rootGroups,
          query,
          isInSubmenu: isSubmenu,
          projectSearchItems
        })
  const displayedHighlightedValue = isBrowsing
    ? highlightedBrowseRow === null
      ? null
      : highlightedBrowseRow.kind === 'up'
        ? BROWSE_UP_VALUE
        : browseEntryValue(highlightedBrowseRow.entry)
    : highlightedItemValue

  const fileManagerName = getLocalFileManagerName(platform)
  const canOpenProjectFromFileManager = isBrowsing && bridge?.pickFolder !== undefined
  const fileManagerInitialPath = canOpenProjectFromFileManager
    ? getFileManagerInitialPath({
        query,
        browseParentPath: browseResult?.parentPath ?? null,
        browseDirectoryPath: browsePath.directoryPath,
        currentProjectCwd
      })
    : undefined

  async function handleOpenProjectFromFileManager(): Promise<void> {
    if (!canOpenProjectFromFileManager || isPickingProjectFolder || !bridge?.pickFolder) {
      return
    }
    setIsPickingProjectFolder(true)
    let pickedPath: string | null = null
    try {
      pickedPath = await bridge.pickFolder(
        fileManagerInitialPath ? { initialPath: fileManagerInitialPath } : undefined
      )
    } catch {
      // Ignore picker failures and leave the palette open.
      setIsPickingProjectFolder(false)
      return
    }
    setIsPickingProjectFolder(false)
    if (!pickedPath) {
      return
    }
    // In the New project and Git URL parent steps the picked folder is the parent.
    if (isNewProjectLocationStep) {
      await handleCreateNewProject(pickedPath)
    } else if (isGitUrlDestinationStep) {
      await handleStartClone(pickedPath)
    } else {
      await handleAddProject(pickedPath)
    }
  }

  function executeItem(item: CommandPaletteActionItem | CommandPaletteSubmenuItem): void {
    if (item.disabled) {
      return
    }

    if (item.kind === 'submenu') {
      pushPaletteView({
        addonIcon: item.addonIcon,
        groups: item.groups,
        ...(item.initialQuery ? { initialQuery: item.initialQuery } : {})
      })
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

  function isPrimaryModifierPressed(event: ReactKeyboardEvent<HTMLInputElement>): boolean {
    return useMetaForMod ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  }

  function runLocalFolderKeyAction(action: LocalFolderKeyAction): void {
    switch (action.kind) {
      case 'open':
        void browseTo(action.name)
        return
      case 'up':
        void browseUp()
        return
      case 'add':
        void handleAddProject(action.path)
        return
      case 'none':
        return
    }
  }

  function runNewProjectKeyAction(action: NewProjectKeyAction): void {
    switch (action.kind) {
      case 'continue':
        void continueToNewProjectLocation()
        return
      case 'exit':
        popView()
        return
      case 'back':
        backToNewProjectName()
        return
      case 'create':
        void handleCreateNewProject(action.parentPath)
        return
      case 'open':
      case 'up':
        runLocalFolderKeyAction(action)
        return
      case 'none':
        return
    }
  }

  function runGitUrlKeyAction(action: GitUrlKeyAction): void {
    switch (action.kind) {
      case 'continue':
        void continueToGitUrlDestination()
        return
      case 'exit':
        popView()
        return
      case 'back':
        backToGitUrl()
        return
      case 'clone':
        void handleStartClone(action.parentPath)
        return
      case 'open':
      case 'up':
        runLocalFolderKeyAction(action)
        return
      case 'none':
        return
    }
  }

  function handleKeyDown(event: BaseUIKeyboardEvent): void {
    const isComposing = event.nativeEvent.isComposing || event.keyCode === 229
    const otherModifier =
      event.shiftKey || event.altKey || (useMetaForMod ? event.ctrlKey : event.metaKey)

    // New project: Enter continues from the name; in the parent folder step
    // Enter browses and the primary modifier + Enter creates the project.
    if (newProjectFlow !== null && !isComposing) {
      const action = resolveNewProjectKeyAction({
        flow: newProjectFlow,
        key: event.key,
        primaryModifier: isPrimaryModifierPressed(event),
        otherModifier,
        query,
        canSubmitBrowsePath: submitState.canSubmitBrowsePath,
        highlightedRow: highlightedBrowseRow,
        exactEntry: exactBrowseEntry,
        typedPath: resolvedAddProjectPath
      })
      if (action !== null) {
        event.preventBaseUIHandler?.()
        event.preventDefault()
        event.stopPropagation()
        runNewProjectKeyAction(action)
        return
      }
    }

    // Git URL: Enter continues from a valid URL; in the destination step Enter
    // browses and the primary modifier + Enter clones into `<parent>/<repo>`.
    if (gitUrlFlow !== null && !isComposing) {
      const action = resolveGitUrlKeyAction({
        flow: gitUrlFlow,
        key: event.key,
        primaryModifier: isPrimaryModifierPressed(event),
        otherModifier,
        query,
        canSubmitBrowsePath: submitState.canSubmitBrowsePath,
        highlightedRow: highlightedBrowseRow,
        exactEntry: exactBrowseEntry,
        typedPath: resolvedAddProjectPath
      })
      if (action !== null) {
        event.preventBaseUIHandler?.()
        event.preventDefault()
        event.stopPropagation()
        runGitUrlKeyAction(action)
        return
      }
    }

    // Folder browser: Enter opens the highlighted row, the primary modifier +
    // Enter adds a project. Base UI's own Enter handling is always suppressed.
    if (isBrowsing && !isComposing) {
      const action = resolveLocalFolderKeyAction({
        key: event.key,
        primaryModifier: isPrimaryModifierPressed(event),
        otherModifier,
        canSubmitBrowsePath: submitState.canSubmitBrowsePath,
        query,
        highlightedRow: highlightedBrowseRow,
        exactEntry: exactBrowseEntry,
        typedPath: resolvedAddProjectPath
      })
      if (action !== null) {
        event.preventBaseUIHandler?.()
        event.preventDefault()
        event.stopPropagation()
        runLocalFolderKeyAction(action)
        return
      }
    }

    if (event.key === 'Backspace' && query === '' && isSubmenu) {
      event.preventDefault()
      popView()
      return
    }

    // Base UI ignores navigation keys with modifiers, so these fallbacks do too.
    if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return

    // Run the tracked highlight directly so Base UI does not also select the
    // row and copy its value into the input.
    if (event.key === 'Enter' && !isComposing) {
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

  const newProjectNameState = getNewProjectNameState(query)
  const gitUrlInputState = getGitUrlInputState(query)
  const browseSubmit = isNewProjectLocationStep
    ? {
        label: isCreatingNewProject ? 'Creating' : NEW_PROJECT_CREATE_LABEL,
        disabled: relativePathNeedsActiveProject || isCreatingNewProject,
        run: () => handleCreateNewProject(browseAddPath)
      }
    : isGitUrlDestinationStep
      ? {
          label: isStartingClone ? 'Cloning' : GIT_URL_CLONE_LABEL,
          disabled: relativePathNeedsActiveProject || isStartingClone,
          run: () => handleStartClone(browseAddPath)
        }
      : {
          label: 'Add',
          disabled: relativePathNeedsActiveProject,
          run: () => handleAddProject(browseAddPath)
        }

  const inputAccessory = isTextStep ? (
    <InputAccessoryButton
      label="Continue"
      shortcutLabel="Enter"
      disabled={isGitUrlStep ? !gitUrlInputState.canContinue : !newProjectNameState.canContinue}
      onClick={() => {
        void (isGitUrlStep ? continueToGitUrlDestination() : continueToNewProjectLocation())
      }}
    />
  ) : isBrowsing ? (
    <InputAccessoryButton
      label={browseSubmit.label}
      shortcutLabel={submitState.addShortcutLabel}
      disabled={browseSubmit.disabled}
      onClick={() => {
        if (browseSubmit.disabled) return
        void browseSubmit.run()
      }}
    />
  ) : null

  const footerTrailing = canOpenProjectFromFileManager ? (
    <CommandFooterAction
      disabled={isPickingProjectFolder}
      onClick={() => {
        void handleOpenProjectFromFileManager()
      }}
    >
      {`Open in ${fileManagerName}`}
    </CommandFooterAction>
  ) : null

  const emptyStateMessage = relativePathNeedsActiveProject
    ? 'Relative paths require an active project.'
    : submitState.isMissingPath
      ? 'Folder does not exist.'
      : isNewProjectLocationStep
        ? `No folders here. Press ${submitState.addShortcutLabel} to create the project here.`
        : isGitUrlDestinationStep
          ? `No folders here. Press ${submitState.addShortcutLabel} to clone here.`
          : isBrowsing
            ? `No matching folders. Press ${submitState.addShortcutLabel} to add the typed path as a project.`
            : undefined

  const sourcePreview: {
    readonly previewTitle: string
    readonly previewDescription: string
    readonly isError?: boolean
  } | null = isNewProjectNameStep
    ? newProjectNameState
    : newProjectFlow?.step === 'location'
      ? getNewProjectLocationPreview({ name: newProjectFlow.name, parentPath: browseAddPath })
      : isGitUrlStep
        ? gitUrlInputState
        : gitUrlFlow?.step === 'destination'
          ? getGitUrlDestinationPreview({ flow: gitUrlFlow, parentPath: browseAddPath })
          : null
  const SourcePreviewIcon = gitUrlFlow !== null ? LinkIcon : FolderGit2Icon

  const footerSecondaryAction =
    isBrowsing && submitState.footerAddLabel !== undefined
      ? {
          shortcutLabel: submitState.addShortcutLabel,
          label: isNewProjectLocationStep
            ? NEW_PROJECT_CREATE_LABEL
            : isGitUrlDestinationStep
              ? GIT_URL_CLONE_LABEL
              : submitState.footerAddLabel
        }
      : undefined

  return (
    <CommandPaletteContent
      // Remounting when folder rows appear or vanish resets Base UI's highlight,
      // so `..` (listed last) never inherits the auto-highlight.
      key={`${viewStack.length}-${newProjectFlow?.step ?? 'none'}-${gitUrlFlow?.step ?? 'none'}-${browseGeneration}-${isBrowsing}-${hasBrowseFolderRows}`}
      aria-label="Command palette"
      autoHighlight={
        isTextStep ? false : isBrowsing ? (hasBrowseFolderRows ? 'always' : false) : 'always'
      }
      footerActionLabel={
        isTextStep ? 'Continue' : isBrowsing ? submitState.footerActionLabel : 'Select'
      }
      {...(footerSecondaryAction ? { footerSecondaryAction } : {})}
      footerTrailing={footerTrailing}
      inputAccessory={inputAccessory}
      inputProps={{
        // The submit button is absolutely positioned over the field, so the
        // inner input must reserve enough room for the full action label.
        ...(isBrowsing || isTextStep
          ? {
              className: browseInputEndPaddingClass({
                wideSubmitLabel: isParentFolderStep
              })
            }
          : {}),
        placeholder: isNewProjectNameStep
          ? NEW_PROJECT_NAME_PLACEHOLDER
          : isGitUrlStep
            ? GIT_URL_PLACEHOLDER
            : getCommandPaletteInputPlaceholder(mode),
        ...(isSubmenu
          ? {
              startAddon: (
                <button
                  type="button"
                  className="flex cursor-pointer items-center"
                  aria-label="Back"
                  onClick={
                    isNewProjectLocationStep
                      ? backToNewProjectName
                      : isGitUrlDestinationStep
                        ? backToGitUrl
                        : popView
                  }
                >
                  <ArrowLeftIcon />
                </button>
              )
            }
          : isBrowsing
            ? { startAddon: <FolderPlusIcon /> }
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
      {sourcePreview !== null ? (
        <div className="p-2 pb-0">
          <div className="flex min-h-8 items-center gap-2 rounded-sm px-2 py-1.5">
            <SourcePreviewIcon className={ITEM_ICON_CLASS} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-foreground text-sm">{sourcePreview.previewTitle}</span>
              <span
                className={
                  sourcePreview.isError
                    ? 'truncate text-destructive-foreground text-xs'
                    : 'truncate text-muted-foreground/85 text-xs'
                }
              >
                {sourcePreview.previewDescription}
              </span>
            </span>
          </div>
          {cloneError !== null ? (
            <p role="alert" className="px-2 pb-1.5 text-destructive-foreground text-xs">
              {cloneError}
            </p>
          ) : null}
        </div>
      ) : null}
      {isBrowsePending && browseResult === null ? (
        <div role="status" className="px-4 py-3 text-sm text-muted-foreground">
          Loading folders...
        </div>
      ) : null}
      {isTextStep ? null : (
        <CommandPaletteResults
          groups={displayedGroups}
          highlightedItemValue={displayedHighlightedValue}
          isActionsOnly={isActionsOnly}
          keybindings={DEFAULT_RESOLVED_KEYBINDINGS}
          onExecuteItem={executeItem}
          {...(emptyStateMessage === undefined || (isBrowsePending && browseResult === null)
            ? {}
            : { emptyStateMessage })}
        />
      )}
    </CommandPaletteContent>
  )
}

/** The submit button laid over the end of the palette input, with its shortcut. */
function InputAccessoryButton(props: {
  readonly label: string
  readonly shortcutLabel: string
  readonly disabled: boolean
  readonly onClick: () => void
}): React.JSX.Element {
  const description = `${props.label} (${props.shortcutLabel})`
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="xs"
            tabIndex={-1}
            className="absolute inset-e-2.5 top-1/2 -translate-y-1/2"
            aria-label={description}
            disabled={props.disabled}
            onMouseDown={(event) => {
              event.preventDefault()
            }}
            onClick={props.onClick}
          />
        }
      >
        <span>{props.label}</span>
        <KbdGroup className="pointer-events-none -me-0.5">
          <Kbd>{props.shortcutLabel}</Kbd>
        </KbdGroup>
      </TooltipTrigger>
      <TooltipPopup side="top">{description}</TooltipPopup>
    </Tooltip>
  )
}
