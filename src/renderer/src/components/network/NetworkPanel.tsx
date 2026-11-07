/**
 * The right panel's Network tab: the requests the project's embedded browser
 * made, newest at the bottom, without opening DevTools. Each row shows the
 * method, URL, status, resource type, duration and whether it came from
 * cache; a pending request updates in place when it finishes, and a failed
 * one (status 400 or above, or a network error) stands out. The user can
 * filter by resource type or to failed requests, search the URLs, open a
 * request's headers (credential values arrive masked from main), copy its
 * URL, and clear the view. Clearing only hides what the tab showed so far;
 * main keeps its log. Unless "Preserve log" is on, a page load also starts the
 * view over: only the requests since the newest main-frame request show.
 * URLs on the previewed page's own origin show as a path; the full URL is the
 * row's hover title.
 *
 * The log is the project's own (`networkLogStore`); the panel's content is
 * keyed by project, so its view state starts fresh per project.
 */
import { ArrowDownUpIcon, GlobeIcon, SearchXIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { isFailedNetworkEntry, type PreviewNetworkEntry } from '@shared/contracts/previewNetwork'
import { LogCopyButton } from '@renderer/components/logs/LogCopyButton'
import { LogEmpty } from '@renderer/components/logs/LogEmpty'
import { LogList } from '@renderer/components/logs/LogList'
import { LogToolbar } from '@renderer/components/logs/LogToolbar'
import { Toggle as ToggleButton } from '@renderer/components/ui/toggle'
import { Toggle, ToggleGroup } from '@renderer/components/ui/toggle-group'
import { cn } from '@renderer/lib/utils'
import { EMPTY_PROJECT_LOG, matchesLogQuery, visibleLog } from '@renderer/logStore.logic'
import { useNetworkLogStore } from '@renderer/networkLogStore'
import { usePreviewStore } from '@renderer/previewStore'
import {
  NETWORK_TYPE_GROUPS,
  NETWORK_TYPE_LABELS,
  networkDuration,
  networkStatus,
  networkTypeGroup,
  networkTypeLabel,
  networkUrlLabel,
  lastNavigationSeq,
  type NetworkTypeGroup
} from './network.logic'

type NetworkTypeFilter = 'all' | NetworkTypeGroup

function isTypeFilter(value: unknown): value is NetworkTypeFilter {
  return value === 'all' || (NETWORK_TYPE_GROUPS as readonly unknown[]).includes(value)
}

function HeaderList({
  title,
  side,
  headers
}: {
  title: string
  side: 'request' | 'response'
  headers: PreviewNetworkEntry['requestHeaders']
}): React.JSX.Element {
  return (
    <section className="flex flex-col gap-0.5" data-headers={side}>
      <h3 className="font-medium text-foreground">{title}</h3>
      {headers.length === 0 ? (
        <p className="text-muted-foreground">None</p>
      ) : (
        <ul className="flex flex-col gap-0.5 font-mono">
          {headers.map((header, index) => (
            <li key={`${index}:${header.name}`} className="break-all" data-header>
              <span className="text-muted-foreground">{header.name}:</span> {header.value}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** A request's detail: its status line or error, and both sides' headers. */
function NetworkDetail({ entry }: { entry: PreviewNetworkEntry }): React.JSX.Element {
  return (
    <div
      className="flex flex-col gap-2 border-border border-t px-3 py-2 text-foreground text-xs"
      data-network-detail
    >
      <p className="break-all font-mono">{entry.url}</p>
      {entry.error !== null && <p className="text-destructive">{entry.error}</p>}
      {entry.statusLine !== '' && <p className="font-mono">{entry.statusLine}</p>}
      <HeaderList title="Request headers" side="request" headers={entry.requestHeaders} />
      <HeaderList title="Response headers" side="response" headers={entry.responseHeaders} />
    </div>
  )
}

function NetworkRow({
  entry,
  pageUrl
}: {
  entry: PreviewNetworkEntry
  pageUrl: string
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const failed = isFailedNetworkEntry(entry)
  const status = networkStatus(entry)
  return (
    <div
      className={cn('group text-xs', failed && 'bg-destructive/4 text-destructive')}
      data-log-row
      data-failed={failed}
    >
      <div className="flex items-center gap-1 pe-2">
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1.5 ps-3 text-start hover:bg-accent/50"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          data-network-summary
        >
          <span className="shrink-0 font-medium font-mono">{entry.method}</span>
          <span className="min-w-0 flex-1 truncate font-mono" title={entry.url} data-network-url>
            {networkUrlLabel(entry.url, pageUrl)}
          </span>
          <span
            className={cn(
              'max-w-40 shrink-0 truncate tabular-nums',
              entry.pending && 'text-muted-foreground'
            )}
            title={status}
          >
            {status}
          </span>
          <span className="shrink-0 text-muted-foreground">
            {networkTypeLabel(entry.resourceType)}
          </span>
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {networkDuration(entry)}
            {entry.fromCache && ' (cache)'}
          </span>
        </button>
        <LogCopyButton label="Copy URL" value={entry.url} />
      </div>
      {open && <NetworkDetail entry={entry} />}
    </div>
  )
}

export function NetworkPanel({ projectId }: { projectId: string }): React.JSX.Element {
  const log = useNetworkLogStore((state) => state.projects[projectId]) ?? EMPTY_PROJECT_LOG
  const load = useNetworkLogStore((state) => state.load)
  const clear = useNetworkLogStore((state) => state.clear)
  const markSeen = useNetworkLogStore((state) => state.markSeen)
  const preview = usePreviewStore((state) => state.projects[projectId])
  const loadPreview = usePreviewStore((state) => state.loadPreview)
  const [typeFilter, setTypeFilter] = useState<NetworkTypeFilter>('all')
  const [failedOnly, setFailedOnly] = useState(false)
  const [preserveLog, setPreserveLog] = useState(false)
  const [query, setQuery] = useState('')

  useEffect(() => {
    void load(projectId)
  }, [load, projectId])

  // Showing the entries is seeing them: the toolbar's badge stops counting them. While
  // the browser is loading or closed the tab shows no entries, so it sees none.
  const entries = log.entries
  const showsEntries = preview?.state.attached === true
  useEffect(() => {
    if (showsEntries) markSeen(projectId)
  }, [entries, markSeen, projectId, showsEntries])

  const hasPreview = preview !== undefined
  useEffect(() => {
    if (!hasPreview) void loadPreview(projectId)
  }, [hasPreview, loadPreview, projectId])

  const navigationSeq = useMemo(
    () => (preserveLog ? 0 : lastNavigationSeq(entries)),
    [entries, preserveLog]
  )
  const all = useMemo(
    () => visibleLog(log, (entry) => entry.seq >= navigationSeq),
    [log, navigationSeq]
  )
  const shown = useMemo(
    () =>
      visibleLog(
        log,
        (entry) =>
          entry.seq >= navigationSeq &&
          (typeFilter === 'all' || networkTypeGroup(entry.resourceType) === typeFilter) &&
          (!failedOnly || isFailedNetworkEntry(entry)) &&
          matchesLogQuery(query, [entry.url])
      ),
    [failedOnly, log, navigationSeq, query, typeFilter]
  )

  if (!preview?.state.attached) {
    return (
      <LogEmpty
        icon={<GlobeIcon />}
        title="The browser is not open"
        description="Open the project's browser to see the requests its pages make."
      />
    )
  }

  const nothingRequested = all.entries.length === 0
  const pageUrl = preview.state.url

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-network-panel>
      <LogToolbar
        query={query}
        onQueryChange={setQuery}
        searchLabel="Search the requests"
        clearLabel="Clear requests"
        clearDisabled={nothingRequested && all.dropped === 0}
        onClear={() => clear(projectId)}
        filters={
          <>
            <ToggleButton
              size="xs"
              variant="ghost"
              className="px-1.5 text-xs"
              pressed={failedOnly}
              onPressedChange={setFailedOnly}
            >
              Failed only
            </ToggleButton>
            <ToggleButton
              size="xs"
              variant="ghost"
              className="px-1.5 text-xs"
              pressed={preserveLog}
              onPressedChange={setPreserveLog}
            >
              Preserve log
            </ToggleButton>
          </>
        }
      />
      <div className="shrink-0 border-border border-b px-2 py-1">
        <ToggleGroup
          className="flex-wrap"
          aria-label="Resource types"
          value={[typeFilter]}
          onValueChange={(next: string[]) => {
            const value = next.at(-1)
            if (isTypeFilter(value)) setTypeFilter(value)
          }}
        >
          <Toggle value="all">All</Toggle>
          {NETWORK_TYPE_GROUPS.map((group) => (
            <Toggle key={group} value={group}>
              {NETWORK_TYPE_LABELS[group]}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
      <LogList
        items={shown.entries}
        itemKey={(entry) => entry.seq}
        renderItem={(entry) => <NetworkRow entry={entry} pageUrl={pageUrl} />}
        dropped={shown.dropped}
        empty={
          nothingRequested ? (
            <LogEmpty
              icon={<ArrowDownUpIcon />}
              title="No requests yet"
              description="The requests the project's pages make show up here."
            />
          ) : (
            <LogEmpty
              icon={<SearchXIcon />}
              title="No requests match"
              description="Try another search, or show every type."
            />
          )
        }
      />
    </div>
  )
}
