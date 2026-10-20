// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * One toast per Git URL clone. The palette that started a clone closes right
 * away, so this is where its progress lives: the toast updates in place as
 * git reports stages, then settles into a success or failure state with the
 * matching action. A clone started from this window opens its project when
 * it is done.
 *
 * dbrowser changes from the upstream coordinator: one environment; no
 * project draft banner to step aside for; closing a failed or cancelled
 * toast forgets the clone (there is no empty project to remove); closing a
 * running toast hides it until the clone settles; a progress bar under the
 * summary.
 */
import { useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef } from 'react'

import type { ProjectCloneSnapshot } from '@shared/contracts'
import { useCloneStore } from '@renderer/cloneStore'
import { ipcErrorMessage } from '@renderer/projectsStore'
import { hiddenToastActionProps, stackedThreadToast, toastManager } from '../ui/toast'
import {
  cloneToastRenderKey,
  describeCloneToast,
  type CloneToastActionKind
} from './projectCloneToast.logic'

interface TrackedToast {
  readonly toastId: ReturnType<typeof toastManager.add>
  /** The last snapshot rendered, so an identical redraw does not touch the toast. */
  readonly renderedKey: string
  readonly phase: ProjectCloneSnapshot['phase']
  /** Closed by the user; stays closed until the clone reaches another phase. */
  readonly closed: boolean
}

function CloneProgressDescription(props: {
  readonly summary: string
  readonly percent: number
}): React.JSX.Element {
  return (
    <span className="flex flex-col gap-1.5">
      <span>{props.summary}</span>
      <span
        className="block h-1 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={props.percent}
      >
        <span
          className="block h-full rounded-full bg-primary transition-[width] duration-200"
          style={{ width: `${props.percent}%` }}
        />
      </span>
    </span>
  )
}

export function ProjectCloneToastCoordinator(): null {
  const navigate = useNavigate()
  const clones = useCloneStore((state) => state.clones)
  const loadClones = useCloneStore((state) => state.load)
  const cancelClone = useCloneStore((state) => state.cancel)
  const retryClone = useCloneStore((state) => state.retry)
  const dismissClone = useCloneStore((state) => state.dismiss)
  const takeOpenOnDone = useCloneStore((state) => state.takeOpenOnDone)
  const toasts = useRef(new Map<string, TrackedToast>())

  useEffect(() => {
    void loadClones()
  }, [loadClones])

  const openProject = useCallback(
    (projectId: string) => {
      void navigate({ to: '/projects/$projectId', params: { projectId } })
    },
    [navigate]
  )

  // The toast mirrors the main process's clone state, so a request that never
  // got there needs its own feedback.
  const runCloneAction = useCallback(async (title: string, action: () => Promise<void>) => {
    try {
      await action()
    } catch (cause) {
      toastManager.add(
        stackedThreadToast({ type: 'error', title, description: ipcErrorMessage(cause) })
      )
    }
  }, [])

  const handleAction = useCallback(
    (kind: CloneToastActionKind, cloneId: string) => {
      const clone = useCloneStore.getState().clones.find((entry) => entry.cloneId === cloneId)
      switch (kind) {
        case 'cancel':
          void runCloneAction('Failed to cancel clone', () => cancelClone(cloneId))
          return
        case 'retry':
          void runCloneAction('Failed to retry clone', () => retryClone(cloneId))
          return
        case 'open': {
          const tracked = toasts.current.get(cloneId)
          if (tracked) toastManager.close(tracked.toastId)
          if (clone?.projectId) openProject(clone.projectId)
          return
        }
      }
    },
    [cancelClone, openProject, retryClone, runCloneAction]
  )

  const handleClosed = useCallback(
    (cloneId: string) => {
      const tracked = toasts.current.get(cloneId)
      if (!tracked) return
      toasts.current.set(cloneId, { ...tracked, closed: true })
      if (tracked.phase === 'failed' || tracked.phase === 'cancelled') {
        void runCloneAction('Failed to dismiss clone', () => dismissClone(cloneId))
      }
    },
    [dismissClone, runCloneAction]
  )

  useEffect(() => {
    const seen = new Set<string>()
    for (const clone of clones) {
      seen.add(clone.cloneId)
      if (clone.phase === 'done' && clone.projectId !== null && takeOpenOnDone(clone.cloneId)) {
        openProject(clone.projectId)
      }

      const key = cloneToastRenderKey(clone)
      const tracked = toasts.current.get(clone.cloneId)
      if (tracked?.renderedKey === key) continue
      if (tracked?.closed && tracked.phase === clone.phase) {
        toasts.current.set(clone.cloneId, { ...tracked, renderedKey: key })
        continue
      }

      const view = describeCloneToast(clone)
      const { action } = view
      const options = stackedThreadToast({
        type: view.type,
        title: view.title,
        description:
          view.percent === null ? (
            view.description
          ) : (
            <CloneProgressDescription summary={view.description} percent={view.percent} />
          ),
        timeout: view.timeout,
        actionProps: action
          ? { children: action.label, onClick: () => handleAction(action.kind, clone.cloneId) }
          : hiddenToastActionProps,
        data: {
          ...(view.type === 'error' ? {} : { hideCopyButton: true }),
          onClose: () => handleClosed(clone.cloneId)
        }
      })
      if (tracked && !tracked.closed) {
        toastManager.update(tracked.toastId, options)
        toasts.current.set(clone.cloneId, { ...tracked, renderedKey: key, phase: clone.phase })
      } else {
        const toastId = toastManager.add(options)
        toasts.current.set(clone.cloneId, {
          toastId,
          renderedKey: key,
          phase: clone.phase,
          closed: false
        })
      }
    }

    // A clone the main process stopped tracking (done and expired, or
    // dismissed) takes its toast with it, unless it already settled into a
    // timed success toast that dismisses itself.
    for (const [cloneId, tracked] of toasts.current) {
      if (seen.has(cloneId)) continue
      if (tracked.phase !== 'done' && !tracked.closed) toastManager.close(tracked.toastId)
      toasts.current.delete(cloneId)
    }
  }, [clones, handleAction, handleClosed, openProject, takeOpenOnDone])

  return null
}
