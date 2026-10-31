import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'

/**
 * A project page renders only for the active workspace. Reaching another
 * project's page (a direct route) requests a switch to it; when the user
 * stays, it goes back to the active workspace's page (or home). When the
 * active workspace moves away from a page it showed (another window, the
 * remove flow), the page follows it. Returns whether the page may render.
 */
export function useWorkspacePageGate(projectId: string, projectExists: boolean): boolean {
  const navigate = useNavigate()
  const loaded = useActiveWorkspaceStore((state) => state.loaded)
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)
  const requestSwitch = useActiveWorkspaceStore((state) => state.requestSwitch)
  // The project this page already switched to (or asked about), so a later
  // change of the active workspace is followed instead of switched back.
  const settled = useRef<string | null>(null)
  const shownProjectId = useRef(projectId)

  useEffect(() => {
    shownProjectId.current = projectId
  }, [projectId])

  useEffect(() => {
    if (!loaded || !projectExists) return
    const goToActive = (): void => {
      const active = useActiveWorkspaceStore.getState().activeProjectId
      void navigate(
        active === null
          ? { to: '/' }
          : { to: '/projects/$projectId', params: { projectId: active } }
      )
    }
    if (activeProjectId === projectId) {
      settled.current = projectId
      return
    }
    if (settled.current === projectId) {
      goToActive()
      return
    }
    settled.current = projectId
    void requestSwitch(projectId).then((switched) => {
      if (!switched && shownProjectId.current === projectId) goToActive()
    })
  }, [activeProjectId, loaded, navigate, projectExists, projectId, requestSwitch])

  return loaded && activeProjectId === projectId
}
