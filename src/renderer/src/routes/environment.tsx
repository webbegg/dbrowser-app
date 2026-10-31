/**
 * Environment: the active workspace's `.env*` files, the app overrides
 * injected at spawn and its secrets (inherited global secrets included), as a
 * main-area page reached from the rail, like the pull request list. The page
 * follows the active workspace: a switch remounts the section, which reads
 * the new workspace and never shows the previous one's drafts.
 */
import { createFileRoute } from '@tanstack/react-router'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { WorkspacePage } from '@renderer/components/WorkspacePage'
import { EnvironmentSection } from '@renderer/components/projectEnv/EnvironmentSection'
import { useProjectsStore } from '@renderer/projectsStore'

export const Route = createFileRoute('/environment')({
  component: EnvironmentPage
})

export function EnvironmentPage(): React.JSX.Element {
  const loaded = useActiveWorkspaceStore((state) => state.loaded)
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)
  const title = useProjectsStore((state) =>
    activeProjectId === null
      ? null
      : (state.projects?.find((project) => project.id === activeProjectId)?.title ?? null)
  )

  return (
    <WorkspacePage title={title === null ? 'Environment' : `Environment · ${title}`}>
      {!loaded ? null : activeProjectId === null ? (
        <p className="text-sm text-muted-foreground">Open a workspace to see its environment.</p>
      ) : (
        // Keyed so a workspace's drafts and revealed secrets never show on another.
        <EnvironmentSection key={activeProjectId} projectId={activeProjectId} />
      )}
    </WorkspacePage>
  )
}
