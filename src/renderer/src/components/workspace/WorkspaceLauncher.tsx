/**
 * The full-screen workspace launcher: every workspace, most recently opened
 * first, with search. For the selected one it spells out what leaving the
 * active workspace stops, as main previews it, and its button names the
 * action. Committing switches without asking again; the launcher already
 * showed the impact. With no active workspace it is the home screen and
 * cannot be closed.
 *
 * The overlay covers the titlebar, so a strip along its top drags the window,
 * and the close button sits below the traffic lights.
 */
import { FolderPlusIcon, XIcon } from 'lucide-react'
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { openCommandPalette } from '@renderer/commandPaletteBus'
import { Button } from '@renderer/components/ui/button'
import { useOpenWorkspace } from '@renderer/hooks/useOpenWorkspace'
import { isElectron } from '@renderer/lib/env'
import { cn } from '@renderer/lib/utils'
import { useProjectsStore } from '@renderer/projectsStore'
import type { Project } from '@shared/contracts'
import {
  describeLauncherAction,
  listLauncherWorkspaces,
  moveLauncherSelection,
  selectLauncherWorkspace,
  type LauncherNotice,
  type LauncherPreview
} from './workspaceLauncher.logic'

const NO_PROJECTS: readonly Project[] = []
const LOADING: LauncherPreview = { status: 'loading' }

/** Main's preview of leaving the active workspace for `targetId`, read once per target. */
function useLeavingPreview(targetId: string | null): LauncherPreview | null {
  const previewSwitch = useActiveWorkspaceStore((state) => state.previewSwitch)
  const [read, setRead] = useState<{ projectId: string; preview: LauncherPreview } | null>(null)

  useEffect(() => {
    if (targetId === null) return
    let cancelled = false
    previewSwitch(targetId).then(
      (preview) => {
        if (cancelled) return
        setRead({
          projectId: targetId,
          preview: preview === null ? { status: 'failed' } : { status: 'ready', preview }
        })
      },
      (cause: unknown) => {
        console.error('Could not preview the workspace switch.', cause)
        if (!cancelled) setRead({ projectId: targetId, preview: { status: 'failed' } })
      }
    )
    return () => {
      cancelled = true
    }
  }, [previewSwitch, targetId])

  if (targetId === null) return null
  return read?.projectId === targetId ? read.preview : LOADING
}

function LeavingNotice({ notice }: { readonly notice: LauncherNotice }): React.JSX.Element {
  if (notice.kind === 'quiet') {
    return <p className="mb-6 text-sm text-muted-foreground">{notice.text}</p>
  }
  return (
    <div className="mb-6 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
      <p className="mb-1 font-medium">{notice.heading}</p>
      <ul className="list-disc pl-5">
        {notice.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  )
}

function WorkspaceInitial({ title }: { readonly title: string }): React.JSX.Element {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-sm font-semibold">
      {title.slice(0, 1).toUpperCase()}
    </span>
  )
}

export function WorkspaceLauncher({
  closable,
  onClose
}: {
  /** `false` while the launcher is the home screen. */
  readonly closable: boolean
  readonly onClose: () => void
}): React.JSX.Element {
  const projects = useProjectsStore((state) => state.projects) ?? NO_PROJECTS
  const activeProjectId = useActiveWorkspaceStore((state) => state.activeProjectId)
  const openWorkspace = useOpenWorkspace()
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [committing, setCommitting] = useState(false)

  const list = useMemo(() => listLauncherWorkspaces(projects, query), [projects, query])
  const selected = selectLauncherWorkspace(list, selectedId, activeProjectId)
  const active = projects.find((project) => project.id === activeProjectId) ?? null
  const leaving = selected !== null && active !== null && selected.id !== active.id
  const preview = useLeavingPreview(leaving ? selected.id : null)
  const action = selected === null ? null : describeLauncherAction({ selected, active, preview })

  const commit = (): void => {
    if (selected === null || action?.ready !== true || committing) return
    setCommitting(true)
    onClose()
    // What leaving stops was shown here, so the switch does not ask again;
    // without a preview the switch asks on its own if it must.
    const confirmed = !leaving || preview?.status === 'ready'
    void openWorkspace(selected.id, { confirmed }).finally(() => setCommitting(false))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape' && closable) {
      event.preventDefault()
      onClose()
    }
  }

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault()
      commit()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setSelectedId(
        moveLauncherSelection(list, selected?.id ?? null, event.key === 'ArrowDown' ? 1 : -1)
      )
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Workspaces"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={cn(
        'fixed inset-0 z-40 flex items-center justify-center bg-background/95 outline-none backdrop-blur-sm',
        // Takes the window's drag areas below (rail, page titlebar) away from the overlay.
        isElectron && '[-webkit-app-region:no-drag]'
      )}
    >
      {isElectron ? (
        <div
          aria-hidden="true"
          className="drag-region absolute inset-x-0 top-0 h-[var(--workspace-topbar-height)]"
        />
      ) : null}
      {closable ? (
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute top-14 right-6 rounded-md p-2 text-muted-foreground outline-hidden ring-ring hover:bg-accent focus-visible:ring-2"
        >
          <XIcon className="size-5" />
        </button>
      ) : null}
      <div className="grid w-[min(920px,92vw)] grid-cols-2 gap-8">
        <div className="flex min-h-0 flex-col">
          <h2 className="mb-1 text-lg font-semibold">Workspaces</h2>
          <p className="mb-3 text-sm text-muted-foreground">
            One runs at a time. Pick the one to work in.
          </p>
          <input
            // The launcher exists to pick a workspace, so typing starts at once.
            autoFocus
            aria-label="Search workspaces"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Search workspaces…"
            className="mb-2 rounded-md border bg-card px-3 py-2 text-sm outline-none focus:border-primary"
          />
          <ul className="max-h-[50vh] overflow-y-auto" aria-label="Workspaces by recency">
            {list.map((project) => (
              <li key={project.id}>
                <button
                  type="button"
                  data-launcher-workspace={project.id}
                  aria-pressed={project.id === selected?.id}
                  onClick={() => setSelectedId(project.id)}
                  onDoubleClick={() => {
                    if (project.id === selected?.id) commit()
                  }}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-md px-2 py-2 text-left outline-hidden ring-ring hover:bg-accent focus-visible:ring-2',
                    project.id === selected?.id && 'bg-accent'
                  )}
                >
                  <WorkspaceInitial title={project.title} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{project.title}</span>
                    <span className="block truncate text-2xs text-muted-foreground">
                      {project.workspaceRoot}
                    </span>
                  </span>
                  {project.id === activeProjectId ? (
                    <span className="text-2xs text-success">active</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => openCommandPalette({ open: 'add-project' })}
            className="mt-2 flex items-center gap-2 rounded-md px-2 py-2 text-sm text-muted-foreground outline-hidden ring-ring hover:bg-accent focus-visible:ring-2 [&_svg]:size-4"
          >
            <FolderPlusIcon />
            Add workspace…
          </button>
        </div>

        <div className="flex flex-col justify-center rounded-xl border bg-card p-6">
          {selected !== null && action !== null ? (
            <>
              <h3 className="text-xl font-semibold">{selected.title}</h3>
              <p className="mb-6 truncate text-sm text-muted-foreground">
                {selected.workspaceRoot}
              </p>
              {action.notice === null ? null : <LeavingNotice notice={action.notice} />}
              <Button disabled={!action.ready || committing} onClick={commit}>
                {action.label}
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {projects.length === 0 ? 'No workspaces yet.' : 'No workspace matches the search.'}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
