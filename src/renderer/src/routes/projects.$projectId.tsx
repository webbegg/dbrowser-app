import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { EllipsisIcon, FolderOpenIcon, FolderXIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useState } from 'react'

import type { WorkspaceSwitchPreview } from '@shared/contracts'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { WorkspacePage } from '@renderer/components/WorkspacePage'
import { BrowserMenuItems } from '@renderer/components/browser/BrowserMenuItems'
import { ProjectBrowser, ProjectBrowserControls } from '@renderer/components/browser/ProjectBrowser'
import { EnvironmentMenuItem } from '@renderer/components/projectEnv/EnvironmentMenuItem'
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
import { toastManager } from '@renderer/components/ui/toast'
import { describeSwitchStops } from '@renderer/components/workspace/switchWorkspace.logic'
import { useDevServerStore } from '@renderer/devServerStore'
import { devServerHasOutput } from '@renderer/devServerStore.logic'
import { useWorkspacePageGate } from '@renderer/hooks/useWorkspacePageGate'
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
 * the folder, opens the right panel on the environment (`.env*` files,
 * overrides and secrets), zooms the page and opens its DevTools, and removes
 * the project. It renders only for the active workspace: reaching another
 * project's page switches to it first (see `useWorkspacePageGate`).
 * Removing it ends with no active workspace; when that stops busy work, the
 * one remove dialog lists everything that stops.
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
  const previewRemoval = useActiveWorkspaceStore((state) => state.previewRemoval)
  const loadTerminals = useTerminalStore((state) => state.loadTerminals)
  const setDevServerTerminal = useTerminalStore((state) => state.setDevServerTerminal)
  const loadDevServer = useDevServerStore((state) => state.loadDevServer)
  const devServerTerminalId = useDevServerStore((state) => {
    const entry = state.projects[projectId]
    return entry?.info && devServerHasOutput(entry.state) ? entry.info.terminalId : null
  })
  // The open remove dialog, with what the removal stops (`null`: nothing to warn about).
  const [removal, setRemoval] = useState<{ preview: WorkspaceSwitchPreview | null } | null>(null)
  const projectExists = project !== null
  // Only the active workspace's page renders; another project's switches first.
  const isActive = useWorkspacePageGate(projectId, projectExists)
  const ready = projectExists && isActive

  // Opening a project bumps it to the top of the palette's quick switcher.
  useEffect(() => {
    if (!ready) return
    void openProject(projectId).catch((cause: unknown) => {
      console.warn('Could not mark the project opened.', cause)
    })
  }, [openProject, projectId, ready])

  // Shells outlive the page in the main process; bring their tabs back.
  useEffect(() => {
    if (!ready) return
    void loadTerminals(projectId)
  }, [loadTerminals, projectId, ready])

  // The dev server keeps running across pages; read where it stands.
  useEffect(() => {
    if (!ready) return
    void loadDevServer(projectId)
  }, [loadDevServer, projectId, ready])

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

  // Waiting for the switch (or the user's answer); nothing of the project runs yet.
  if (!isActive) {
    return <WorkspacePage title={project.title}>{null}</WorkspacePage>
  }

  const fileManagerName = getLocalFileManagerName(navigator.platform)

  const askToRemove = (): void => {
    void previewRemoval(project.id)
      .then((preview) => setRemoval({ preview }))
      .catch((cause: unknown) => {
        toastManager.add({
          type: 'error',
          title: 'Failed to remove project',
          description: ipcErrorMessage(cause)
        })
      })
  }
  const removalStops =
    removal?.preview?.needsConfirm === true ? describeSwitchStops(removal.preview.closes) : []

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
      rightPanelProjectId={project.id}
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
            <EnvironmentMenuItem projectId={project.id} />
            <MenuSeparator />
            <BrowserMenuItems projectId={project.id} />
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={askToRemove}>
              <Trash2Icon />
              Remove project
            </MenuItem>
          </MenuPopup>
        </Menu>
      }
      footer={<TerminalDrawer projectId={project.id} />}
    >
      <ProjectBrowser projectId={project.id} projectTitle={project.title} />
      <AlertDialog open={removal !== null} onOpenChange={(open) => !open && setRemoval(null)}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{`Remove ${project.title}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {removalStops.length > 0
                ? 'Removes the project from dbrowser. Files on disk are not touched. Removing it stops everything it runs:'
                : 'Removes the project from dbrowser. Files on disk are not touched.'}
            </AlertDialogDescription>
            {removalStops.length > 0 ? (
              <ul className="mt-2 list-disc pl-5 text-sm">
                {removalStops.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>Cancel</AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setRemoval(null)
                // Main switches to no active workspace before removing it.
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
              {removalStops.length > 0 ? 'Stop and remove' : 'Remove project'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </WorkspacePage>
  )
}
