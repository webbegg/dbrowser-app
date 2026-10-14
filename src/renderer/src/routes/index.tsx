import { createFileRoute } from '@tanstack/react-router'
import { FolderPlusIcon, PlusIcon } from 'lucide-react'

import { openCommandPalette } from '@renderer/commandPaletteBus'
import { useProjectsStore } from '@renderer/projectsStore'
import { WorkspacePage } from '@renderer/components/WorkspacePage'
import { Button } from '@renderer/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@renderer/components/ui/empty'

export const Route = createFileRoute('/')({
  component: ProjectHomeRoute
})

function ProjectHomeRoute(): React.JSX.Element {
  const hasProjects = useProjectsStore((state) => (state.projects?.length ?? 0) > 0)
  return (
    <WorkspacePage title="Projects" contentClassName="min-h-full justify-center">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FolderPlusIcon />
          </EmptyMedia>
          <EmptyTitle>{hasProjects ? 'Open a project' : 'No projects yet'}</EmptyTitle>
          <EmptyDescription>
            {hasProjects
              ? 'Pick a project in the sidebar, or add another local folder or Git repository.'
              : 'Add a local folder or clone a Git repository to open its dev server here.'}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button size="sm" onClick={() => openCommandPalette({ open: 'add-project' })}>
            <PlusIcon className="size-3.5" />
            Add project
          </Button>
        </EmptyContent>
      </Empty>
    </WorkspacePage>
  )
}
