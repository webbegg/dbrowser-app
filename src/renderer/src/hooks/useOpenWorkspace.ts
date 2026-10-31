import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'

/**
 * Opens a project's page by making it the active workspace first: the
 * switch may ask before stopping busy work, and staying leaves the current
 * page as it was. Resolves `true` once the project's page opened.
 */
export function useOpenWorkspace(): (projectId: string) => Promise<boolean> {
  const navigate = useNavigate()
  const requestSwitch = useActiveWorkspaceStore((state) => state.requestSwitch)
  return useCallback(
    async (projectId) => {
      if (!(await requestSwitch(projectId))) return false
      await navigate({ to: '/projects/$projectId', params: { projectId } })
      return true
    },
    [navigate, requestSwitch]
  )
}
