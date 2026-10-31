// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * What the list shows when it has no rows to show.
 *
 * The drawing is the page's own subject rather than a stock empty box: two branch lines and the
 * node where a change would land, in the stroke language the row icons already use. Nothing
 * found leaves the branch unjoined — the gap is the whole picture, so it is drawn once and the
 * variants only decide whether the seam closes.
 *
 * An empty page and an unread one look the same, so the states that are showing a host's answer
 * offer to ask for it again. With no active workspace there is nobody to ask, so the page asks
 * the reader to open one instead. A workspace whose remotes name no GitHub repository says pull
 * requests are unavailable, and why; checking again reads its remotes anew.
 *
 * GitHub search leaves out repositories the token cannot see without saying so, so an empty
 * answer is as likely a token without access to a private repository as a narrow filter; both
 * states with a host's answer say so, and a filtered one offers to clear every filter at once.
 *
 * The in-flight search state (a loading ghost list) arrives with the pull request list itself.
 */
import { FilterXIcon, FolderOpenIcon, SearchIcon } from 'lucide-react'

import { openCommandPalette } from '../../commandPaletteBus'
import { Button } from '../ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '../ui/empty'
import { RefreshIcon } from '../ui/refresh-icon'

/**
 * Drawn at the weight of the icons beside it rather than as an illustration with its own
 * palette, so an empty page reads as the same surface with nothing on it.
 */
const TOKEN_ACCESS_HINT =
  'A private repository shows up here only when your GitHub token has access to it. Check the token’s repository access in Settings → Source control.'

function TokenAccessHint() {
  return <EmptyDescription className="text-xs">{TOKEN_ACCESS_HINT}</EmptyDescription>
}

function ClearFiltersButton({ onClearFilters }: { onClearFilters: () => void }) {
  return (
    <Button size="sm" variant="outline" onClick={onClearFilters}>
      <FilterXIcon className="size-3.5" />
      Clear all filters
    </Button>
  )
}

function BranchMark({ joined }: { joined: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 120 72"
      className="h-20 w-32 text-muted-foreground/60"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {/* The base line the change would land on, always whole. */}
      <path d="M10 58h100" className="text-muted-foreground/30" stroke="currentColor" />
      <circle cx="10" cy="58" r="5" fill="currentColor" fillOpacity={0.25} />
      <circle cx="110" cy="58" r="5" fill="currentColor" fillOpacity={0.25} />
      {joined ? (
        // A branch that leaves the base and comes back: the shape of a change that landed.
        <path d="M30 58c0-18 8-26 24-26h12c16 0 24 8 24 26" />
      ) : (
        <>
          {/* The same branch, stopped short. What is missing is the join, so that is what the
              drawing withholds. */}
          <path d="M30 58c0-18 8-26 24-26h4" />
          <path
            d="M90 58c0-18-8-26-24-26h-4"
            strokeDasharray="2 7"
            className="text-muted-foreground/50"
          />
        </>
      )}
      <circle
        cx="60"
        cy="32"
        r={joined ? 5 : 4}
        fill={joined ? 'currentColor' : 'none'}
        fillOpacity={0.25}
        className={joined ? undefined : 'text-muted-foreground/45'}
      />
    </svg>
  )
}

/** The active workspace as the empty state speaks of it. */
export interface PullRequestListWorkspace {
  readonly title: string
  /** Whether its remotes name a repository on github.com. */
  readonly hasRepository: boolean
}

export function PullRequestListEmptyState({
  query,
  filtered,
  workspace,
  canLoadMore,
  loadingMore,
  refreshing,
  onClearQuery,
  onClearFilters,
  onLoadMore,
  onRefresh
}: {
  /** The text being searched for, so the reader is told what was searched rather than guessing. */
  query: string
  /** True when a state, involvement or host filter is narrowing the list. */
  filtered: boolean
  /**
   * The active workspace, or null when none is. The list is read from its remote, so without
   * one, or without a GitHub repository, no filter or search could help.
   */
  workspace: PullRequestListWorkspace | null
  canLoadMore: boolean
  loadingMore: boolean
  /** A re-read of the hosts is already running, from here or from the header. */
  refreshing: boolean
  onClearQuery: () => void
  /** Puts every filter back at the default scope, keeping the search and the sort. */
  onClearFilters: () => void
  onLoadMore: () => void
  onRefresh: () => void
}) {
  // Ahead of the search and the filters, because neither can produce a row until a workspace
  // with a GitHub repository is open.
  if (workspace === null) {
    return (
      <Empty>
        <BranchMark joined={false} />
        <EmptyHeader>
          <EmptyTitle>No workspace is open</EmptyTitle>
          <EmptyDescription>
            Open a workspace, and the pull requests of its GitHub repository appear here.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button size="sm" onClick={() => openCommandPalette()}>
            <FolderOpenIcon className="size-3.5" />
            Open a workspace
          </Button>
        </EmptyContent>
      </Empty>
    )
  }

  if (!workspace.hasRepository) {
    return (
      <Empty>
        <BranchMark joined={false} />
        <EmptyHeader>
          <EmptyTitle>Pull requests are unavailable</EmptyTitle>
          <EmptyDescription>
            {workspace.title} has no GitHub repository. Pull requests appear here when its
            `upstream` or `origin` remote is on github.com.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button size="sm" variant="outline" disabled={refreshing} onClick={onRefresh}>
            <RefreshIcon size="sm" refreshing={refreshing} />
            {refreshing ? 'Checking...' : 'Check again'}
          </Button>
        </EmptyContent>
      </Empty>
    )
  }

  if (query.length > 0) {
    return (
      <Empty>
        <BranchMark joined={false} />
        <EmptyHeader>
          {/* A pasted paragraph is still a search, but it is not a title. */}
          <EmptyTitle>
            Nothing matches “{query.length > 48 ? `${query.slice(0, 48)}…` : query}”
          </EmptyTitle>
          <EmptyDescription>
            The hosts were searched for it. Try fewer words, or search by number, author or branch.
          </EmptyDescription>
          <TokenAccessHint />
        </EmptyHeader>
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" variant="outline" onClick={onClearQuery}>
            <SearchIcon className="size-3.5" />
            Clear search
          </Button>
          {filtered ? <ClearFiltersButton onClearFilters={onClearFilters} /> : null}
          {/* The hosts answered this query once; a pull request opened since then would answer
              differently, and nothing on screen says which of the two the reader is looking at. */}
          <Button size="sm" variant="outline" disabled={refreshing} onClick={onRefresh}>
            <RefreshIcon size="sm" refreshing={refreshing} />
            {refreshing ? 'Checking...' : 'Check again'}
          </Button>
        </div>
      </Empty>
    )
  }

  return (
    <Empty>
      <BranchMark joined={false} />
      <EmptyHeader>
        <EmptyTitle>{filtered ? 'Nothing under these filters' : 'No pull requests'}</EmptyTitle>
        <EmptyDescription>
          {filtered
            ? 'Widen the state or involvement filter to see more.'
            : 'Pull requests from this workspace’s repository appear here.'}
        </EmptyDescription>
        <TokenAccessHint />
      </EmptyHeader>
      <div className="flex flex-wrap justify-center gap-2">
        {filtered ? <ClearFiltersButton onClearFilters={onClearFilters} /> : null}
        {canLoadMore ? (
          <Button size="sm" variant="outline" disabled={loadingMore} onClick={onLoadMore}>
            {loadingMore ? 'Loading...' : 'Load more pull requests'}
          </Button>
        ) : null}
        <Button size="sm" variant="outline" disabled={refreshing} onClick={onRefresh}>
          <RefreshIcon size="sm" refreshing={refreshing} />
          {refreshing ? 'Checking...' : 'Check again'}
        </Button>
      </div>
    </Empty>
  )
}
