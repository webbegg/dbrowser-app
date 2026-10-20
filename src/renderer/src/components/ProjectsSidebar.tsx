// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * dbrowser's main sidebar: brand header, project search, the Projects group
 * and the utility footer. Modeled on the upstream thread sidebar's chrome
 * (search row, segmented header buttons, empty state) without its thread logic.
 */
import { FolderIcon, FolderPlusIcon, SearchIcon, XIcon } from 'lucide-react'
import { useMemo, useRef, useState, type ReactNode } from 'react'

import { openCommandPalette } from '@renderer/commandPaletteBus'
import { isElectron } from '@renderer/lib/env'
import { normalizeSearchText } from '@renderer/lib/utils'
import { SidebarChromeFooter, SidebarChromeHeader } from './sidebar/SidebarChrome'
import { Button } from './ui/button'
import {
  SidebarContent,
  SidebarGroup,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem
} from './ui/sidebar'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip'

export interface SidebarProject {
  readonly id: string
  readonly title: string
  readonly workspaceRoot: string
}

function openAddProject(): void {
  openCommandPalette({ open: 'add-project' })
}

function SidebarHeaderIconButton({
  label,
  onClick,
  children
}: {
  label: string
  onClick: () => void
  children: ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <SidebarMenuButton
            size="icon"
            type="button"
            aria-label={label}
            onClick={onClick}
            className="relative size-7 shrink-0"
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup side="bottom">{label}</TooltipPopup>
    </Tooltip>
  )
}

function ProjectSearchHeader({
  query,
  onQueryChange
}: {
  query: string
  onQueryChange: (value: string) => void
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <div className="flex items-center gap-1">
      <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground">
        <SearchIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
        <SidebarInput
          ref={inputRef}
          nativeInput
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query.length > 0) {
              event.preventDefault()
              onQueryChange('')
            }
          }}
          placeholder="Search"
          aria-label="Search projects"
          className="min-w-0 flex-1"
        />
        {query.length > 0 ? (
          <Button
            type="button"
            size="icon-micro"
            variant="ghost-muted"
            className="shrink-0"
            aria-label="Clear project search"
            onClick={() => {
              onQueryChange('')
              inputRef.current?.focus()
            }}
          >
            <XIcon className="size-3" />
          </Button>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center">
        <SidebarHeaderIconButton label="Add project" onClick={openAddProject}>
          <FolderPlusIcon />
        </SidebarHeaderIconButton>
      </div>
    </div>
  )
}

export function ProjectsSidebar({
  projects = [],
  activeProjectId = null,
  onSelectProject
}: {
  projects?: ReadonlyArray<SidebarProject>
  activeProjectId?: string | null
  onSelectProject?: (project: SidebarProject) => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const visibleProjects = useMemo(() => {
    const normalizedQuery = normalizeSearchText(query)
    if (normalizedQuery.length === 0) return projects
    return projects.filter((project) =>
      normalizeSearchText(`${project.title} ${project.workspaceRoot}`).includes(normalizedQuery)
    )
  }, [projects, query])

  return (
    <>
      <SidebarChromeHeader isElectron={isElectron} />
      <SidebarContent
        className="min-h-full"
        fixedHeader={
          <SidebarGroup className="z-[1]">
            <ProjectSearchHeader query={query} onQueryChange={setQuery} />
          </SidebarGroup>
        }
      >
        <SidebarGroup className="flex-1" role="presentation">
          <div className="flex h-7 items-center px-2 text-xs font-medium text-sidebar-muted-foreground">
            Projects
          </div>
          {visibleProjects.length > 0 ? (
            <SidebarMenu aria-label="Projects">
              {visibleProjects.map((project) => (
                <SidebarMenuItem key={project.id}>
                  <SidebarMenuButton
                    title={project.workspaceRoot}
                    isActive={project.id === activeProjectId}
                    aria-current={project.id === activeProjectId ? 'page' : undefined}
                    onClick={() => onSelectProject?.(project)}
                  >
                    <FolderIcon />
                    <span>{project.title}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          ) : (
            <div className="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs text-muted-foreground/60">
              {projects.length === 0 ? (
                <>
                  <span>No projects yet</span>
                  <button
                    type="button"
                    onClick={openAddProject}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                  >
                    <FolderPlusIcon className="-mx-0.5 size-3" />
                    Add project
                  </button>
                </>
              ) : (
                'No matching projects'
              )}
            </div>
          )}
        </SidebarGroup>
      </SidebarContent>
      <SidebarChromeFooter />
    </>
  )
}
