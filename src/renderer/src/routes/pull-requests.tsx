// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Pull Requests: the pull requests of the active workspace's GitHub
 * repository. The list follows the active workspace: a switch reads the new
 * repository and never shows the previous one. All list state lives in the
 * URL query (state, involvement, sort, host, typed query and the filter
 * menu), and the
 * last controls used are remembered in localStorage so the page reopens the
 * way it was left. Free text waits 250 ms before it is sent to GitHub; until
 * the answer lands, the rows already on screen are narrowed locally.
 *
 * Selecting a row opens that pull request in a split view beside the list.
 * The selection lives in the URL too (`selectedProjectId`,
 * `selectedRepository`, `selectedNumber`), apart from the list controls, so
 * changing a filter keeps the open pull request and a reload or Back restores
 * it. Escape or the panel's close button closes it.
 *
 * Ported from the upstream list route without its multi-server pieces, the
 * right-panel placement of the detail and the condensing scroll header.
 */
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import {
  ArrowDownUpIcon,
  CalendarArrowDownIcon,
  CalendarArrowUpIcon,
  ChevronDownIcon,
  ClockIcon,
  EyeIcon,
  GithubIcon,
  KeyRoundIcon,
  LayersIcon,
  ListChecksIcon,
  Maximize2Icon,
  Minimize2Icon,
  PenLineIcon,
  Plug2Icon,
  UserLockIcon,
  UsersIcon,
  type LucideIcon
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import type {
  PullRequestInvolvement,
  PullRequestListEntry,
  PullRequestListError,
  PullRequestListFilters,
  PullRequestListState
} from '@shared/contracts'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { WorkspacePage } from '@renderer/components/WorkspacePage'
import { PullRequestListEmptyState } from '@renderer/components/pullRequest/PullRequestListEmptyState'
import {
  PullRequestFilterOptionIcon,
  PullRequestFiltersMenu,
  PullRequestSearchInput,
  type PullRequestFilterOption
} from '@renderer/components/pullRequest/PullRequestListFilters'
import { PullRequestListGhost } from '@renderer/components/pullRequest/PullRequestGhosts'
import { PullRequestDetailPanel } from '@renderer/components/pullRequest/PullRequestDetailPanel'
import { PullRequestRow } from '@renderer/components/pullRequest/PullRequestRow'
import { PullRequestsUnavailableState } from '@renderer/components/pullRequest/PullRequestsUnavailableState'
import { PullRequestGlyph } from '@renderer/components/pullRequest/pullRequestIcons'
import {
  MATCHED_ELSEWHERE_SCORE,
  collectPullRequestListFacets,
  filterPullRequestsByInvolvement,
  groupPullRequestsByInvolvement,
  matchesPullRequestFilters,
  matchesPullRequestQuery,
  narrowPullRequestsToFilters,
  parsePullRequestQuery,
  pullRequestEntryKey,
  pullRequestEntryViewer,
  rankPullRequestMatches,
  scorePullRequestMatch,
  sortPullRequestGroups
} from '@renderer/components/pullRequest/pullRequestList.logic'
import {
  isPullRequestChecksFilter,
  isPullRequestDraftFilter,
  isPullRequestInvolvement,
  isPullRequestListSort,
  isPullRequestListState,
  isPullRequestReviewFilter,
  CLEARED_PULL_REQUEST_LIST_FILTERS,
  pullRequestListPreferences,
  readPullRequestListPreferences,
  writePullRequestListPreferences,
  type PullRequestListPreferencePatch,
  type PullRequestListPreferences,
  type PullRequestListSort
} from '@renderer/components/pullRequest/pullRequestListPreferences'
import {
  clearPullRequestSelection,
  decodePullRequestSelection,
  isSelectedPullRequest,
  pullRequestErrorPresentation,
  pullRequestSelectionFromSearch,
  selectPullRequestSearch,
  shouldCloseDetailOnKey,
  type PullRequestSelectionSearch
} from '@renderer/components/pullRequest/pullRequestDetail.logic'
import { useLiveRefresh } from '@renderer/components/pullRequest/useLiveRefresh'
import { Button } from '@renderer/components/ui/button'
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger
} from '@renderer/components/ui/menu'
import { RefreshIcon } from '@renderer/components/ui/refresh-icon'
import { Separator } from '@renderer/components/ui/separator'
import { toastManager } from '@renderer/components/ui/toast'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { ipcErrorMessage, useProjectsStore } from '@renderer/projectsStore'
import {
  pullRequestListKey,
  usePullRequestsStore,
  type PullRequestListQuestion
} from '@renderer/pullRequestsStore'

/**
 * Every list control is optional in the URL; absent ones fall back to the
 * defaults. The selected pull request rides beside them.
 */
export type PullRequestsSearch = Partial<PullRequestListPreferences> &
  PullRequestSelectionSearch & {
    readonly labels?: ReadonlyArray<string>
  }

/** Long enough that a keystroke does not become a request, short enough to feel answered. */
const SEARCH_DEBOUNCE_MS = 250
/**
 * The list reads again once a minute while it is showing (and on the way
 * back to the window). Upstream's route comment says "once a minute" while
 * its live-refresh hook defaults to five minutes; dbrowser takes the minute.
 */
const LIVE_REFRESH_INTERVAL_MS = 60_000
const MAX_SEARCH_LABELS = 10
const MAX_SEARCH_VALUE_LENGTH = 200

const GROUP_ICONS: Record<string, LucideIcon> = {
  authored: PenLineIcon,
  reviewRequested: EyeIcon,
  others: UsersIcon
}

const INVOLVEMENT_TABS = [
  { value: 'all', label: 'All', Icon: LayersIcon },
  { value: 'reviewing', label: 'Reviewing', Icon: EyeIcon },
  { value: 'authored', label: 'Authored', Icon: PenLineIcon }
] as const satisfies ReadonlyArray<PullRequestFilterOption<PullRequestInvolvement>>

const STATE_TABS = [
  { value: 'all', label: 'All', Icon: LayersIcon },
  { value: 'open', label: 'Open', Icon: PullRequestGlyph.pullRequest },
  { value: 'closed', label: 'Closed', Icon: PullRequestGlyph.closed },
  { value: 'merged', label: 'Merged', Icon: PullRequestGlyph.merged }
] as const satisfies ReadonlyArray<PullRequestFilterOption<PullRequestListState>>

const SORT_OPTIONS = [
  { value: 'ready', label: 'Merge readiness', Icon: ListChecksIcon },
  { value: 'blocked', label: 'Blocked on me', Icon: UserLockIcon },
  { value: 'updated', label: 'Recently updated', Icon: ClockIcon },
  { value: 'newest', label: 'Newest shown', Icon: CalendarArrowDownIcon },
  { value: 'oldest', label: 'Oldest shown', Icon: CalendarArrowUpIcon },
  { value: 'largest', label: 'Largest shown', Icon: Maximize2Icon },
  { value: 'smallest', label: 'Smallest shown', Icon: Minimize2Icon }
] as const satisfies ReadonlyArray<PullRequestFilterOption<PullRequestListSort>>

/** GitHub is the only host for now; the provider control stays so more slot in later. */
const HOST_OPTIONS: ReadonlyArray<PullRequestFilterOption<string>> = [
  { value: '', label: 'All', Icon: Plug2Icon },
  { value: 'github.com', label: 'GitHub', Icon: GithubIcon }
]

function boundedSearchString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim().slice(0, MAX_SEARCH_VALUE_LENGTH)
    : undefined
}

function searchLabels(raw: unknown): ReadonlyArray<string> | undefined {
  const values = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []
  const labels: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const label = boundedSearchString(value)
    if (label === undefined || seen.has(label.toLowerCase())) continue
    labels.push(label)
    seen.add(label.toLowerCase())
    if (labels.length === MAX_SEARCH_LABELS) break
  }
  return labels.length === 0 ? undefined : labels
}

export function validatePullRequestsSearch(raw: Record<string, unknown>): PullRequestsSearch {
  const q = typeof raw.q === 'string' && raw.q ? raw.q.slice(0, MAX_SEARCH_VALUE_LENGTH) : undefined
  const host = boundedSearchString(raw.host)
  const author = boundedSearchString(raw.author)
  const labels = searchLabels(raw.labels)
  return {
    ...(isPullRequestInvolvement(raw.involvement) ? { involvement: raw.involvement } : {}),
    ...(isPullRequestListState(raw.state) ? { state: raw.state } : {}),
    ...(isPullRequestListSort(raw.sort) && raw.sort !== 'ready' ? { sort: raw.sort } : {}),
    ...(host ? { host } : {}),
    ...(q ? { q } : {}),
    ...(isPullRequestDraftFilter(raw.draft) ? { draft: raw.draft } : {}),
    ...(isPullRequestReviewFilter(raw.review) ? { review: raw.review } : {}),
    ...(isPullRequestChecksFilter(raw.checks) ? { checks: raw.checks } : {}),
    ...(author ? { author } : {}),
    ...(labels ? { labels } : {}),
    ...decodePullRequestSelection(raw)
  }
}

/** The search for new list controls; the open pull request stays open. */
export function listScopeSearch(
  next: PullRequestListPreferences,
  current: PullRequestsSearch
): PullRequestsSearch {
  const { selectedProjectId, selectedRepository, selectedNumber } = current
  return {
    ...pullRequestListPreferences(next),
    ...(selectedProjectId === undefined ? {} : { selectedProjectId }),
    ...(selectedRepository === undefined ? {} : { selectedRepository }),
    ...(selectedNumber === undefined ? {} : { selectedNumber })
  }
}

/** Whether the URL names any list control; a link that only selects a pull request does not. */
export function hasListControls(search: PullRequestsSearch): boolean {
  return Object.keys(clearPullRequestSelection(search)).length > 0
}

export const Route = createFileRoute('/pull-requests')({
  validateSearch: validatePullRequestsSearch,
  component: PullRequestsRoute
})

/** The scope a bare `/pull-requests` already shows, so restoring it would change nothing. */
function isDefaultListScope(preferences: PullRequestListPreferences): boolean {
  const kept = pullRequestListPreferences(preferences)
  return Object.keys(kept).length === 2 && kept.involvement === 'all' && kept.state === 'open'
}

function useDebouncedValue<A>(value: A, delayMs: number): A {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [delayMs, value])
  return debounced
}

function PullRequestGroupHeader({
  group
}: {
  group: { key: string; label: string; entries: ReadonlyArray<unknown> }
}): React.JSX.Element {
  const Icon = GROUP_ICONS[group.key] ?? LayersIcon
  return (
    <div className="flex items-center gap-2 px-3 pb-1 text-xs font-medium text-muted-foreground/70">
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <h2 className="shrink-0">{group.label}</h2>
      <span className="shrink-0 tabular-nums text-muted-foreground/50">{group.entries.length}</span>
      <Separator className="min-w-2 flex-1" />
    </div>
  )
}

function CompactFilterMenu<Value extends string>({
  label,
  triggerIcon,
  triggerLabel,
  iconOnly = false,
  value,
  options,
  onChange
}: {
  label: string
  triggerIcon?: ReactNode
  triggerLabel?: string
  iconOnly?: boolean
  value: Value
  options: ReadonlyArray<PullRequestFilterOption<Value>>
  onChange: (value: Value) => void
}): React.JSX.Element | null {
  const current = options.find((option) => option.value === value) ?? options[0]
  if (!current) return null
  return (
    <Menu>
      <MenuTrigger
        aria-label={triggerLabel || iconOnly ? `${label}: ${current.label}` : label}
        title={iconOnly ? `${label}: ${current.label}` : undefined}
        render={<Button variant="outline" size={iconOnly ? 'icon' : 'default'} />}
        className="min-w-0"
      >
        {iconOnly ? (
          <current.Icon aria-hidden className="size-4" />
        ) : triggerLabel ? (
          <>
            {triggerIcon}
            <span>{triggerLabel}</span>
          </>
        ) : (
          <>
            <span className="truncate">{current.label}</span>
            <ChevronDownIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/70" />
          </>
        )}
      </MenuTrigger>
      <MenuPopup align="start" side="bottom">
        <MenuRadioGroup value={value} onValueChange={(next) => onChange(next as Value)}>
          {options.map((option) => (
            <MenuRadioItem key={option.value} value={option.value}>
              <span className="flex min-w-0 items-center gap-2">
                <PullRequestFilterOptionIcon option={option} />
                {option.label}
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  )
}

function PullRequestRefreshControl({
  refreshing,
  onRefresh
}: {
  refreshing: boolean
  onRefresh: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon"
            variant="outline"
            aria-label="Refresh pull requests"
            onClick={onRefresh}
            disabled={refreshing}
          />
        }
      >
        <RefreshIcon size="md" refreshing={refreshing} />
      </TooltipTrigger>
      <TooltipPopup>Refresh pull requests</TooltipPopup>
    </Tooltip>
  )
}

/** What a failed list read means for the reader, and the fix they can take from here. */
function errorPresentation(error: PullRequestListError): { title: string; detail: string } {
  return pullRequestErrorPresentation(error, 'Could not load pull requests')
}

function PullRequestsRoute(): React.JSX.Element {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const involvement = search.involvement ?? 'all'
  const state = search.state ?? 'open'
  const sort = search.sort ?? 'ready'

  const projects = useProjectsStore((store) => store.projects)
  const workspaceLoaded = useActiveWorkspaceStore((store) => store.loaded)
  const activeProjectId = useActiveWorkspaceStore((store) => store.activeProjectId)
  const loadWorkspace = useActiveWorkspaceStore((store) => store.load)
  const result = usePullRequestsStore((store) => store.result)
  const resultKey = usePullRequestsStore((store) => store.resultKey)
  const listError = usePullRequestsStore((store) => store.error)
  const loading = usePullRequestsStore((store) => store.loading)
  const refreshing = usePullRequestsStore((store) => store.refreshing)
  const load = usePullRequestsStore((store) => store.load)
  const refresh = usePullRequestsStore((store) => store.refresh)
  const openUrl = usePullRequestsStore((store) => store.openUrl)

  const updateSearch = useCallback(
    (next: PullRequestListPreferences) =>
      void navigate({ search: (current) => listScopeSearch(next, current), replace: true }),
    [navigate]
  )

  // Arriving with no list controls in the URL (the sidebar, the palette, a
  // link that only selects a pull request) reopens the list the way it was left.
  const restoredRef = useRef(false)
  useEffect(() => {
    if (restoredRef.current) return
    restoredRef.current = true
    if (hasListControls(search)) return
    const remembered = readPullRequestListPreferences()
    if (!isDefaultListScope(remembered)) updateSearch(remembered)
  }, [search, updateSearch])

  const updateListScope = (patch: PullRequestListPreferencePatch): void => {
    const next = pullRequestListPreferences({
      ...search,
      ...patch,
      involvement: patch.involvement ?? involvement,
      state: patch.state ?? state
    } as PullRequestListPreferences)
    writePullRequestListPreferences(next)
    updateSearch(next)
  }

  const typedQuery = (search.q ?? '').trim()
  const sentQuery = useDebouncedValue(typedQuery, SEARCH_DEBOUNCE_MS)
  const querySettled = typedQuery === sentQuery
  const typedParsed = useMemo(() => parsePullRequestQuery(typedQuery), [typedQuery])
  const sentParsed = useMemo(() => parsePullRequestQuery(sentQuery), [sentQuery])

  const menuFilters = useMemo(
    (): PullRequestListFilters => ({
      ...(search.draft ? { draft: search.draft } : {}),
      ...(search.review ? { review: search.review } : {}),
      ...(search.checks ? { checks: search.checks } : {}),
      ...(search.author ? { author: search.author } : {}),
      ...(search.labels ? { labels: search.labels.map((label) => [label]) } : {})
    }),
    [search.author, search.checks, search.draft, search.labels, search.review]
  )
  const menuFiltered = Object.keys(menuFilters).length > 0
  // A typed qualifier wins over the menu's answer for the same thing.
  const filters = useMemo(
    (): PullRequestListFilters => ({ ...menuFilters, ...sentParsed.filters }),
    [menuFilters, sentParsed.filters]
  )
  const localFilters = useMemo(
    (): PullRequestListFilters => ({ ...menuFilters, ...typedParsed.filters }),
    [menuFilters, typedParsed.filters]
  )

  useEffect(() => {
    void loadWorkspace()
  }, [loadWorkspace])
  const activeProject = projects?.find((project) => project.id === activeProjectId) ?? null
  // A workspace whose folder moved may name another repository.
  const activeRoot = activeProject?.workspaceRoot ?? null

  // Main answers for its own active workspace; the id keys the answer to it.
  const input = useMemo(
    (): PullRequestListQuestion => ({
      workspaceId: activeProjectId ?? '',
      state,
      involvement,
      ...(Object.keys(filters).length > 0 ? { filters } : {}),
      ...(sentParsed.text ? { query: sentParsed.text } : {})
    }),
    [activeProjectId, filters, involvement, sentParsed.text, state]
  )
  const inputKey = pullRequestListKey(input)

  useEffect(() => {
    if (activeProjectId === null) return
    void load(input)
    // The input is keyed by its JSON, the active workspace included.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputKey, activeRoot, load])

  useLiveRefresh(() => void load({ ...input, background: true }), {
    enabled: activeProjectId !== null,
    intervalMs: LIVE_REFRESH_INTERVAL_MS
  })

  const refreshFromHost = (): void => {
    if (activeProjectId !== null) void refresh(input)
  }

  const settled = resultKey === inputKey
  const viewers = useMemo(() => result?.viewers ?? {}, [result?.viewers])
  const shownEntries = useMemo((): ReadonlyArray<PullRequestListEntry> => {
    const entries = result?.entries ?? []
    if (settled && querySettled)
      return narrowPullRequestsToFilters(entries, { state, host: search.host })
    // The answer is for an earlier question: narrow what was read to the new
    // one locally until the host's own answer lands.
    const narrowed = filterPullRequestsByInvolvement(
      narrowPullRequestsToFilters(entries, { state, host: search.host }),
      viewers,
      involvement
    ).filter((entry) =>
      matchesPullRequestFilters(entry, localFilters, pullRequestEntryViewer(entry, viewers))
    )
    return typedParsed.text.length > 0 && !querySettled
      ? narrowed.filter((entry) => matchesPullRequestQuery(entry, typedParsed.text))
      : narrowed
  }, [
    involvement,
    localFilters,
    querySettled,
    result?.entries,
    search.host,
    settled,
    state,
    typedParsed.text,
    viewers
  ])

  const displayGroups = useMemo(
    () =>
      sortPullRequestGroups(
        groupPullRequestsByInvolvement(
          rankPullRequestMatches(shownEntries, typedParsed.text),
          viewers
        ),
        sort,
        typedParsed.text,
        undefined,
        involvement
      ),
    [involvement, shownEntries, sort, typedParsed.text, viewers]
  )
  const facets = useMemo(
    () => collectPullRequestListFacets(result?.entries ?? [], state),
    [result?.entries, state]
  )

  const { selectedProjectId, selectedRepository, selectedNumber } = search
  const selection = useMemo(
    () =>
      pullRequestSelectionFromSearch(
        { selectedProjectId, selectedRepository, selectedNumber },
        activeProjectId
      ),
    [activeProjectId, selectedNumber, selectedProjectId, selectedRepository]
  )
  const selectEntry = useCallback(
    (entry: PullRequestListEntry) =>
      void navigate({ search: (current) => selectPullRequestSearch(current, entry) }),
    [navigate]
  )
  const closeSelection = useCallback(
    () => void navigate({ search: (current) => clearPullRequestSelection(current) }),
    [navigate]
  )
  // A selection of another workspace (left behind by a switch, or a deep link)
  // never opens: it leaves the URL once the active workspace is known.
  const foreignSelection =
    workspaceLoaded && selectedProjectId !== undefined && selectedProjectId !== activeProjectId
  useEffect(() => {
    if (!foreignSelection) return
    void navigate({ search: (current) => clearPullRequestSelection(current), replace: true })
  }, [foreignSelection, navigate])
  const selectionOpen = selection !== null
  useEffect(() => {
    if (!selectionOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (shouldCloseDetailOnKey(event)) closeSelection()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeSelection, selectionOpen])

  const openEntry = useCallback(
    (entry: PullRequestListEntry) => {
      openUrl(entry.url).catch((cause: unknown) => {
        toastManager.add({
          type: 'error',
          title: 'Could not open the pull request',
          description: ipcErrorMessage(cause)
        })
      })
    },
    [openUrl]
  )

  const connectGitHub = (): void =>
    void navigate({ to: '/settings', search: { section: 'source-control' } })

  const shownCount = shownEntries.length
  // The store drops the previous workspace's answer on a switch, so a new
  // workspace starts here, on the ghost, until its own answer lands.
  const firstLoad =
    !workspaceLoaded || (activeProjectId !== null && result === null && listError === null)
  const authError = listError?.kind === 'auth_required' || listError?.kind === 'auth_invalid'
  const noRepositories = settled && result !== null && result.repositoryCount === 0
  // The one repository's search failed: say why rather than "No pull requests".
  const searchError = settled && shownCount === 0 ? result?.errors[0] : undefined
  const workspace = {
    title: activeProject?.title ?? 'This workspace',
    hasRepository: !noRepositories
  }

  let body: ReactNode
  if (firstLoad) {
    body = <PullRequestListGhost rows={7} />
  } else if (activeProjectId === null) {
    body = (
      <PullRequestListEmptyState
        query=""
        filtered={false}
        workspace={null}
        canLoadMore={false}
        loadingMore={false}
        refreshing={false}
        onClearQuery={() => updateListScope({ q: undefined })}
        onClearFilters={() => updateListScope(CLEARED_PULL_REQUEST_LIST_FILTERS)}
        onLoadMore={() => undefined}
        onRefresh={refreshFromHost}
      />
    )
  } else if (listError !== null && (authError || shownCount === 0)) {
    const presentation = errorPresentation(listError)
    body = (
      <PullRequestsUnavailableState
        title={presentation.title}
        error={presentation.detail}
        refreshing={refreshing || loading}
        onRetry={refreshFromHost}
        {...(authError
          ? {
              action: (
                <Button size="sm" onClick={connectGitHub}>
                  <KeyRoundIcon aria-hidden className="size-3.5" />
                  Connect GitHub
                </Button>
              )
            }
          : {})}
      />
    )
  } else if (noRepositories) {
    body = (
      <PullRequestListEmptyState
        query=""
        filtered={false}
        workspace={workspace}
        canLoadMore={false}
        loadingMore={false}
        refreshing={refreshing}
        onClearQuery={() => updateListScope({ q: undefined })}
        onClearFilters={() => updateListScope(CLEARED_PULL_REQUEST_LIST_FILTERS)}
        onLoadMore={() => undefined}
        onRefresh={refreshFromHost}
      />
    )
  } else if (searchError !== undefined) {
    body = (
      <PullRequestsUnavailableState
        error={searchError.message}
        refreshing={refreshing}
        onRetry={refreshFromHost}
      />
    )
  } else if (shownCount === 0 && (!settled || loading)) {
    body = (
      <PullRequestListGhost
        rows={7}
        {...(typedQuery.length > 0 ? { caption: `Searching GitHub for “${typedQuery}”` } : {})}
      />
    )
  } else if (shownCount === 0) {
    body = (
      <PullRequestListEmptyState
        query={typedQuery}
        filtered={
          menuFiltered || state !== 'open' || involvement !== 'all' || search.host !== undefined
        }
        workspace={workspace}
        canLoadMore={false}
        loadingMore={false}
        refreshing={refreshing}
        onClearQuery={() => updateListScope({ q: undefined })}
        onClearFilters={() => updateListScope(CLEARED_PULL_REQUEST_LIST_FILTERS)}
        onLoadMore={() => undefined}
        onRefresh={refreshFromHost}
      />
    )
  } else {
    body = (
      <div className="space-y-3">
        {displayGroups.map((group) => (
          <div key={group.key} className="space-y-0.5">
            <PullRequestGroupHeader group={group} />
            {group.entries.map((entry) => (
              <PullRequestRow
                key={pullRequestEntryKey(entry)}
                entry={entry}
                showRepository
                selected={isSelectedPullRequest(selection, entry)}
                matchedElsewhere={
                  typedParsed.text.length > 0 &&
                  scorePullRequestMatch(entry, typedParsed.text) <= MATCHED_ELSEWHERE_SCORE
                }
                onSelect={selectEntry}
                onOpenOnGitHub={openEntry}
              />
            ))}
          </div>
        ))}
      </div>
    )
  }

  const list = (
    <>
      <div className="@container/pr-list flex flex-wrap items-center gap-2">
        <div className="min-w-0 basis-full @lg/pr-list:basis-0 @lg/pr-list:flex-1">
          <PullRequestSearchInput
            value={search.q ?? ''}
            busy={typedQuery.length > 0 && (!querySettled || loading)}
            onChange={(query) => updateListScope({ q: query || undefined })}
          />
        </div>
        <CompactFilterMenu
          label="Sort pull requests"
          triggerIcon={<ArrowDownUpIcon aria-hidden className="size-4" />}
          triggerLabel="Sort"
          value={sort}
          options={SORT_OPTIONS}
          onChange={(next) => updateListScope({ sort: next })}
        />
        <PullRequestFiltersMenu
          state={state}
          stateOptions={STATE_TABS}
          onState={(next) => updateListScope({ state: next })}
          involvement={involvement}
          involvementOptions={INVOLVEMENT_TABS}
          onInvolvement={(next) => updateListScope({ involvement: next })}
          filters={menuFilters}
          onFilters={(next) =>
            updateListScope({
              draft: next.draft,
              review: next.review,
              checks: next.checks,
              author: next.author,
              labels: next.labels?.flatMap((group) => group)
            })
          }
          authorOptions={facets.authors}
          labelOptions={facets.labels}
          host={search.host}
          hostOptions={HOST_OPTIONS}
          onHost={(host) => updateListScope({ host })}
        />
        <CompactFilterMenu
          label="Filter by provider"
          iconOnly={search.host !== undefined}
          triggerIcon={<Plug2Icon aria-hidden className="size-4" />}
          triggerLabel="All"
          value={search.host ?? ''}
          options={HOST_OPTIONS}
          onChange={(next) => updateListScope({ host: next === '' ? undefined : next })}
        />
        <PullRequestRefreshControl refreshing={refreshing} onRefresh={refreshFromHost} />
      </div>

      {body}

      {listError !== null && !authError && shownCount > 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs">
          <span>{errorPresentation(listError).detail} Showing the last pull requests loaded.</span>
          <Button size="xs" variant="outline" onClick={refreshFromHost} disabled={refreshing}>
            Retry
          </Button>
        </div>
      ) : null}
      {settled && result?.truncated && shownCount > 0 ? (
        <div className="flex justify-center py-3 text-xs text-muted-foreground">
          <span>Narrow your search to find more pull requests.</span>
        </div>
      ) : null}
    </>
  )

  if (selection === null) {
    return (
      <WorkspacePage title="Pull Requests" width="expanded" contentClassName="min-h-full gap-4">
        {list}
      </WorkspacePage>
    )
  }

  return (
    <WorkspacePage title="Pull Requests" fill>
      <div className="flex min-h-0 flex-1">
        <div className="topbar-scroll-fade min-h-0 w-[min(42%,30rem)] shrink-0 overflow-y-auto border-r border-border/60">
          <div className="flex min-h-full flex-col gap-4 px-3 pt-4 pb-12">{list}</div>
        </div>
        <div className="min-h-0 min-w-0 flex-1">
          <PullRequestDetailPanel
            selection={selection}
            onClose={closeSelection}
            onConnectGitHub={connectGitHub}
          />
        </div>
      </div>
    </WorkspacePage>
  )
}
