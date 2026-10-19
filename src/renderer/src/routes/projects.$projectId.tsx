import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { FolderIcon, FolderOpenIcon, FolderXIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { WorkspacePage } from '@renderer/components/WorkspacePage'
import { DevServerControl } from '@renderer/components/devServer/DevServerControl'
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
 * A project's home: its dev server control, its environment (`.env*` files,
 * overrides and secrets), and the terminal drawer at the bottom (shell tabs
 * plus the dev server output). A later phase puts the
 * embedded browser here.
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

  return (
    <WorkspacePage title={project.title} footer={<TerminalDrawer projectId={project.id} />}>
      <div className="flex flex-col gap-6 py-8">
        <div className="flex items-start gap-3">
          <FolderIcon className="mt-1 size-5 shrink-0 text-icon-muted" />
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="truncate font-semibold text-lg text-foreground">{project.title}</h2>
            <p className="break-all font-mono text-muted-foreground text-xs">
              {project.workspaceRoot}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void revealProject(project.id).catch((cause: unknown) => {
                toastManager.add({
                  type: 'error',
                  title: `Could not open in ${fileManagerName}`,
                  description: ipcErrorMessage(cause)
                })
              })
            }}
          >
            <FolderOpenIcon className="size-3.5" />
            {`Reveal in ${fileManagerName}`}
          </Button>
          <Button size="sm" variant="destructive-outline" onClick={() => setConfirmingRemove(true)}>
            <Trash2Icon className="size-3.5" />
            Remove project
          </Button>
        </div>
        <DevServerControl projectId={project.id} projectTitle={project.title} />
        <EnvironmentSection projectId={project.id} />
      </div>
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
