/**
 * The right panel's Console tab: the warnings and errors the project's
 * embedded browser logged, newest at the bottom, without opening DevTools.
 * The user can show errors only, search the messages and their source,
 * expand a long message, copy an entry, and clear the view. Clearing only
 * hides what the tab showed so far; main keeps its log, so the agent's
 * `preview_console` still reads it.
 *
 * The log is the project's own (`consoleLogStore`); the panel's content is
 * keyed by project, so the search and filter start fresh per project.
 */
import { CircleAlertIcon, CircleXIcon, GlobeIcon, ScrollTextIcon, SearchXIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import type { PreviewConsoleEntry } from '@shared/contracts/previewConsole'
import { ExpandableText } from '@renderer/components/logs/ExpandableText'
import { LogCopyButton } from '@renderer/components/logs/LogCopyButton'
import { LogList } from '@renderer/components/logs/LogList'
import { LogToolbar } from '@renderer/components/logs/LogToolbar'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@renderer/components/ui/empty'
import { Toggle, ToggleGroup } from '@renderer/components/ui/toggle-group'
import { useConsoleLogStore } from '@renderer/consoleLogStore'
import { cn } from '@renderer/lib/utils'
import { EMPTY_PROJECT_LOG, matchesLogQuery, visibleLog } from '@renderer/logStore.logic'
import { usePreviewStore } from '@renderer/previewStore'

type ConsoleFilter = 'all' | 'errors'

function ConsoleEmpty({
  icon,
  title,
  description
}: {
  icon: React.JSX.Element
  title: string
  description: string
}): React.JSX.Element {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

/** The source's file name, e.g. `app.js` for `http://localhost:5173/src/app.js`. */
function sourceName(source: string): string {
  try {
    const name = new URL(source).pathname.split('/').filter(Boolean).at(-1)
    return name ?? source
  } catch {
    return source
  }
}

function sourceLocation(entry: PreviewConsoleEntry, source: string): string {
  return entry.line > 0 ? `${source}:${entry.line}` : source
}

/** What the copy button copies: the message, then where it was logged. */
function consoleEntryText(entry: PreviewConsoleEntry): string {
  return entry.source === '' ? entry.text : `${entry.text}\n${sourceLocation(entry, entry.source)}`
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], { hour12: false })
}

function ConsoleRow({ entry }: { entry: PreviewConsoleEntry }): React.JSX.Element {
  const isError = entry.level === 'error'
  const LevelIcon = isError ? CircleXIcon : CircleAlertIcon
  return (
    <div
      className={cn(
        'group flex items-start gap-2 px-3 py-1.5 text-xs',
        isError ? 'bg-destructive/4' : 'bg-warning/4'
      )}
      data-log-row
      data-level={entry.level}
    >
      <LevelIcon
        aria-label={isError ? 'Error' : 'Warning'}
        className={cn('mt-0.5 size-3.5 shrink-0', isError ? 'text-destructive' : 'text-warning')}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <ExpandableText text={entry.text} className="font-mono" data-log-message />
        <div className="flex min-w-0 gap-2 text-muted-foreground">
          <span className="shrink-0 tabular-nums">{formatTime(entry.timestamp)}</span>
          {entry.source !== '' && (
            <span className="truncate" title={sourceLocation(entry, entry.source)}>
              {sourceLocation(entry, sourceName(entry.source))}
            </span>
          )}
        </div>
      </div>
      <LogCopyButton label="Copy message" value={consoleEntryText(entry)} />
    </div>
  )
}

export function ConsolePanel({ projectId }: { projectId: string }): React.JSX.Element {
  const log = useConsoleLogStore((state) => state.projects[projectId]) ?? EMPTY_PROJECT_LOG
  const load = useConsoleLogStore((state) => state.load)
  const clear = useConsoleLogStore((state) => state.clear)
  const preview = usePreviewStore((state) => state.projects[projectId])
  const loadPreview = usePreviewStore((state) => state.loadPreview)
  const [filter, setFilter] = useState<ConsoleFilter>('all')
  const [query, setQuery] = useState('')

  useEffect(() => {
    void load(projectId)
  }, [load, projectId])

  const hasPreview = preview !== undefined
  useEffect(() => {
    if (!hasPreview) void loadPreview(projectId)
  }, [hasPreview, loadPreview, projectId])

  const all = useMemo(() => visibleLog(log, () => true), [log])
  const shown = useMemo(
    () =>
      visibleLog(
        log,
        (entry) =>
          (filter === 'all' || entry.level === 'error') &&
          matchesLogQuery(query, [entry.text, entry.source])
      ),
    [filter, log, query]
  )

  if (!preview?.state.attached) {
    return (
      <ConsoleEmpty
        icon={<GlobeIcon />}
        title="The browser is not open"
        description="Open the project's browser to see the warnings and errors its pages log."
      />
    )
  }

  const nothingLogged = all.entries.length === 0
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-console-panel>
      <LogToolbar
        query={query}
        onQueryChange={setQuery}
        searchLabel="Search the console"
        clearLabel="Clear console"
        clearDisabled={nothingLogged && all.dropped === 0}
        onClear={() => clear(projectId)}
        filters={
          <ToggleGroup
            aria-label="Console levels"
            value={[filter]}
            onValueChange={(next: string[]) => {
              const value = next.at(-1)
              if (value === 'all' || value === 'errors') setFilter(value)
            }}
          >
            <Toggle value="all">All</Toggle>
            <Toggle value="errors">Errors</Toggle>
          </ToggleGroup>
        }
      />
      <LogList
        items={shown.entries}
        itemKey={(entry) => entry.seq}
        renderItem={(entry) => <ConsoleRow entry={entry} />}
        dropped={shown.dropped}
        empty={
          nothingLogged ? (
            <ConsoleEmpty
              icon={<ScrollTextIcon />}
              title="No warnings or errors yet"
              description="Warnings and errors the project's pages log show up here."
            />
          ) : (
            <ConsoleEmpty
              icon={<SearchXIcon />}
              title="No messages match"
              description="Try another search, or show every level."
            />
          )
        }
      />
    </div>
  )
}
