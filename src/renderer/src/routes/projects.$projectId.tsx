import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { EllipsisIcon, FolderOpenIcon, FolderXIcon, KeyRoundIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { WorkspacePage } from '@renderer/components/WorkspacePage'
import { BrowserMenuItems } from '@renderer/components/browser/BrowserMenuItems'
import { ProjectBrowser, ProjectBrowserControls } from '@renderer/components/browser/ProjectBrowser'
import { EnvironmentSection } from '@renderer/components/projectEnv/EnvironmentSection'
import { TerminalDrawer } from '@renderer/components/terminal/TerminalDrawer'
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle
} from '@renderer/components/ui/alert-dialog'
import { Button } from '@renderer/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@renderer/components/ui/empty'
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from '@renderer/components/ui/menu'
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from '@renderer/components/ui/sheet'
import { toastManager } from '@renderer/components/ui/toast'
import { useDevServerStore } from '@renderer/devServerStore'
import { devServerHasOutput } from '@renderer/devServerStore.logic'
import { getLocalFileManagerName } from '@renderer/lib/utils'
import { ipcErrorMessage, useProjectsStore } from '@renderer/projectsStore'
import { useTerminalStore } from '@renderer/terminalStore'

export const Route = createFileRoute('/projects/$projectId')({
  component: ProjectHomeRoute
})

/**
 * A project's home: the embedded browser fills the page, its controls (back,
 * forward, reload, URL bar, dev server control) in the titlebar instead of
 * the project title, with the terminal drawer at the
 * bottom (shell tabs plus the dev server output). The titlebar's menu reveals
 * the folder, opens the environment (`.env*` files, overrides and secrets)
 * in a sheet until it moves to the right panel, zooms the page and opens its
 * DevTools, and removes the project.
 */
function ProjectHomeRoute(): React.JSX.Element {
  const { projectId } = Route.useParams()
  const navigate = useNavigate()
  const project = useProjectsStore(
    (state) => state.projects?.find((entry) => entry.id === projectId) ?? null
  )
  const isLoaded = useProjectsStore((state) => state.projects !== null)
  const openProject = useProjectsStore((state) => state.openProject)
  const revealProject = useProjectsStore((state) => state.revealProject)
  const removeProject = useProjectsStore((state) => state.removeProject)
  const loadTerminals = useTerminalStore((state) => state.loadTerminals)
  const setDevServerTerminal = useTerminalStore((state) => state.setDevServerTerminal)
  const loadDevServer = useDevServerStore((state) => state.loadDevServer)
  const devServerTerminalId = useDevServerStore((state) => {
    const entry = state.projects[projectId]
    return entry?.info && devServerHasOutput(entry.state) ? entry.info.terminalId : null
  })
  const [confirmingRemove, setConfirmingRemove] = useState(false)
  const [environmentOpen, setEnvironmentOpen] = useState(false)
  const projectExists = project !== null

  // Opening a project bumps it to the top of the palette's quick switcher.
  useEffect(() => {
    if (!projectExists) return
    void openProject(projectId).catch((cause: unknown) => {
      console.warn('Could not mark the project opened.', cause)
    })
  }, [openProject, projectExists, projectId])

  // Shells outlive the page in the main process; bring their tabs back.
  useEffect(() => {
    if (!projectExists) return
    void loadTerminals(projectId)
  }, [loadTerminals, projectExists, projectId])

  // The dev server keeps running across pages; read where it stands.
  useEffect(() => {
    if (!projectExists) return
    void loadDevServer(projectId)
  }, [loadDevServer, projectExists, projectId])

  // Once the dev server ran, its output gets a drawer tab.
  useEffect(() => {
    if (devServerTerminalId !== null) setDevServerTerminal(projectId, devServerTerminalId)
  }, [devServerTerminalId, projectId, setDevServerTerminal])

  if (!project) {
    return (
      <WorkspacePage title="Project" contentClassName="min-h-full justify-center">
        {isLoaded ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FolderXIcon />
              </EmptyMedia>
              <EmptyTitle>Project not found</EmptyTitle>
              <EmptyDescription>It may have been removed from the project list.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button size="sm" variant="outline" onClick={() => void navigate({ to: '/' })}>
                Back to projects
              </Button>
            </EmptyContent>
          </Empty>
        ) : null}
      </WorkspacePage>
    )
  }

  const fileManagerName = getLocalFileManagerName(navigator.platform)

  const reveal = (): void => {
    void revealProject(project.id).catch((cause: unknown) => {
      toastManager.add({
        type: 'error',
        title: `Could not open in ${fileManagerName}`,
        description: ipcErrorMessage(cause)
      })
    })
  }

  return (
    <WorkspacePage
      title={project.title}
      fill
      titlebar={<ProjectBrowserControls projectId={project.id} projectTitle={project.title} />}
      headerActions={
        <Menu>
          <MenuTrigger
            render={<Button size="icon-sm" variant="ghost" aria-label="Project actions" />}
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end" side="bottom">
            <MenuItem onClick={reveal}>
              <FolderOpenIcon />
              {`Reveal in ${fileManagerName}`}
            </MenuItem>
            <MenuItem onClick={() => setEnvironmentOpen(true)}>
              <KeyRoundIcon />
              Environment
            </MenuItem>
            <MenuSeparator />
            <BrowserMenuItems projectId={project.id} />
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={() => setConfirmingRemove(true)}>
              <Trash2Icon />
              Remove project
            </MenuItem>
          </MenuPopup>
        </Menu>
      }
      footer={<TerminalDrawer projectId={project.id} />}
    >
      <ProjectBrowser projectId={project.id} projectTitle={project.title} />
      <Sheet open={environmentOpen} onOpenChange={setEnvironmentOpen}>
        <SheetPopup side="right" className="w-[min(40rem,100vw)] max-w-none">
          <SheetHeader>
            <SheetTitle>Environment</SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
            <EnvironmentSection projectId={project.id} />
          </div>
        </SheetPopup>
      </Sheet>
      <AlertDialog open={confirmingRemove} onOpenChange={setConfirmingRemove}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{`Remove ${project.title}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              Removes the project from dbrowser. Files on disk are not touched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>Cancel</AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmingRemove(false)
                void removeProject(project.id)
                  .then(() => navigate({ to: '/' }))
                  .catch((cause: unknown) => {
                    toastManager.add({
                      type: 'error',
                      title: 'Failed to remove project',
                      description: ipcErrorMessage(cause)
                    })
                  })
              }}
            >
              Remove project
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </WorkspacePage>
  )
}
