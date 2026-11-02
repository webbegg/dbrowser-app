/**
 * The Checks tab: the branch's merge readiness in one place, as Conductor's
 * Checks tab gathers it. From the top: the project's local git status
 * (uncommitted files, unpushed commits), then the pull request's checks
 * grouped as failing, pending, passing and skipped (required ones marked,
 * each opening its details on GitHub), then its unresolved review threads
 * (each opening on GitHub). Without a pull request it shows only the local
 * git status, under a note that says there is none and why.
 *
 * The pull request is the header's (`currentPullRequestStore`, which the
 * header keeps fresh); the review threads are the detail view's read
 * (`usePullRequestReviewThreads`), read again when the window regains focus.
 * The git status is read when the tab shows, on window focus, and every few
 * seconds while the window is visible.
 */
import {
  ArrowUpRightIcon,
  CircleCheckIcon,
  CloudUploadIcon,
  FilePenLineIcon,
  GitPullRequestArrowIcon,
  MessageSquareIcon,
  type LucideIcon
} from 'lucide-react'
import { useEffect, type MouseEvent, type ReactNode } from 'react'

import type { PullRequestCheck, PullRequestDetail } from '@shared/contracts/pullRequestDetail'
import type { PullRequestReviewThread } from '@shared/contracts/pullRequestReviewThreads'
import {
  pullRequestCheckBucketPresentation,
  pullRequestChecksTruncatedNote
} from '@renderer/components/pullRequest/pullRequestDetail.logic'
import { markdownLinkTarget } from '@renderer/components/pullRequest/pullRequestMarkdown.logic'
import { usePullRequestLinkOpener } from '@renderer/components/pullRequest/usePullRequestLinkOpener'
import { Badge } from '@renderer/components/ui/badge'
import {
  selectProjectCurrentPullRequest,
  useCurrentPullRequestStore
} from '@renderer/currentPullRequestStore'
import { usePullRequestReviewThreads } from '@renderer/hooks/usePullRequestReviewThreads'
import { cn } from '@renderer/lib/utils'
import { selectProjectLocalGitStatus, useLocalGitStatusStore } from '@renderer/localGitStatusStore'
import {
  CHECK_GROUP_LABEL,
  CHECKS_REFRESH_INTERVAL_MS,
  gitStatusView,
  groupPullRequestChecks,
  noPullRequestNote,
  reviewThreadLine,
  unresolvedReviewThreads,
  type GitStatusLine,
  type GitStatusTone
} from './checksTab.logic'
import { pullRequestHeaderView } from './pullRequestHeader.logic'

type OpenLink = ReturnType<typeof usePullRequestLinkOpener>

const GIT_STATUS_ICON: Readonly<Record<GitStatusLine['key'], LucideIcon>> = {
  uncommitted: FilePenLineIcon,
  unpushed: CloudUploadIcon
}

const GIT_STATUS_TONE: Readonly<Record<GitStatusTone, string>> = {
  clean: 'text-success-foreground',
  pending: 'text-warning-foreground',
  muted: 'text-muted-foreground'
}

function openPullRequestOnGitHub(url: string): Promise<void> {
  const open = window.desktopBridge?.openPullRequestUrl
  return open ? open(url) : Promise.reject(new Error('Open the desktop app to follow links.'))
}

/** Reads now, on window focus, and on an interval while the window is visible. */
function useLiveLocalGitStatus(projectId: string): void {
  const refresh = useLocalGitStatusStore((state) => state.refresh)
  useEffect(() => {
    const read = (): void => {
      void refresh(projectId)
    }
    const onInterval = (): void => {
      if (document.visibilityState === 'visible') read()
    }
    read()
    const timer = setInterval(onInterval, CHECKS_REFRESH_INTERVAL_MS)
    window.addEventListener('focus', read)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', read)
    }
  }, [projectId, refresh])
}

/** Follows a GitHub link without leaving the panel's own navigation. */
function linkClick(
  url: string | null,
  openLink: OpenLink
): {
  readonly href: string
  readonly onClick: (event: MouseEvent<HTMLAnchorElement>) => void
} | null {
  const target = markdownLinkTarget(url)
  if (target === null) return null
  return {
    href: target.url,
    onClick: (event) => {
      event.preventDefault()
      openLink(target)
    }
  }
}

function Section({
  name,
  title,
  aside,
  children
}: {
  name: string
  title: string
  aside?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <section aria-label={title} className="py-1" data-checks-section={name}>
      <h3 className="flex h-7 items-center gap-2 px-3 font-medium text-[11px] text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {aside}
      </h3>
      {children}
    </section>
  )
}

function Quiet({ children }: { children: ReactNode }): React.JSX.Element {
  return <p className="px-3 py-1 text-muted-foreground text-xs">{children}</p>
}

function GitStatusSection({ projectId }: { projectId: string }): React.JSX.Element {
  useLiveLocalGitStatus(projectId)
  const entry = useLocalGitStatusStore((state) => selectProjectLocalGitStatus(state, projectId))
  const view = gitStatusView(entry)
  return (
    <Section name="git-status" title="Git status">
      {view.kind === 'loading' ? <Quiet>Reading git status…</Quiet> : null}
      {view.kind === 'error' ? (
        <div className="px-3 py-1 text-xs">
          <p className="font-medium text-foreground">{view.title}</p>
          {view.detail ? <p className="text-muted-foreground">{view.detail}</p> : null}
        </div>
      ) : null}
      {view.kind === 'lines' ? (
        <ul aria-label="Git status">
          {view.lines.map((line) => {
            const Icon = line.tone === 'clean' ? CircleCheckIcon : GIT_STATUS_ICON[line.key]
            return (
              <li
                key={line.key}
                className="flex h-7 items-center gap-2 px-3 text-xs"
                title={
                  line.key === 'unpushed' && view.upstream !== null
                    ? `Compared with ${view.upstream}`
                    : undefined
                }
              >
                <Icon aria-hidden className={cn('size-3.5 shrink-0', GIT_STATUS_TONE[line.tone])} />
                <span className="min-w-0 truncate text-foreground" data-git-status={line.key}>
                  {line.text}
                </span>
              </li>
            )
          })}
        </ul>
      ) : null}
    </Section>
  )
}

function CheckRow({
  check,
  openLink
}: {
  check: PullRequestCheck
  openLink: OpenLink
}): React.JSX.Element {
  const presentation = pullRequestCheckBucketPresentation(check.bucket)
  const link = linkClick(check.url, openLink)
  const label = (
    <>
      <span className="truncate font-medium text-foreground" data-check-name="">
        {check.name}
      </span>
      {check.workflow ? (
        <span className="shrink truncate text-muted-foreground">{check.workflow}</span>
      ) : null}
    </>
  )
  return (
    <li
      className="flex h-7 items-center gap-2 px-3 text-xs hover:bg-accent/60"
      title={check.description ?? undefined}
      data-check-row=""
    >
      <presentation.Icon
        aria-hidden
        className={cn('size-3.5 shrink-0', presentation.toneClassName)}
      />
      <span className="sr-only">{presentation.label}</span>
      {link ? (
        <a
          href={link.href}
          rel="noopener noreferrer"
          onClick={link.onClick}
          className="flex min-w-0 flex-1 items-center gap-1.5 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`${check.name}: open details on GitHub`}
        >
          {label}
          <ArrowUpRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        </a>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-1.5">{label}</span>
      )}
      {check.required ? (
        <Badge size="sm" variant="outline" data-check-required="">
          Required
        </Badge>
      ) : null}
    </li>
  )
}

function ChecksSection({
  detail,
  openLink
}: {
  detail: PullRequestDetail
  openLink: OpenLink
}): React.JSX.Element {
  const groups = groupPullRequestChecks(detail.checks.items)
  const truncatedNote = pullRequestChecksTruncatedNote(detail.checks)
  return (
    <Section name="checks" title="Checks">
      {groups.length === 0 ? <Quiet>No checks reported</Quiet> : null}
      {groups.map((group) => (
        <div key={group.key} data-check-group={group.key}>
          <div
            className="flex h-6 items-center gap-1.5 px-3 text-[11px] text-muted-foreground"
            data-check-group-label=""
          >
            <span>{CHECK_GROUP_LABEL[group.key]}</span>
            <span className="rounded-sm bg-muted px-1 tabular-nums leading-4">
              {group.checks.length}
            </span>
          </div>
          <ul aria-label={`${CHECK_GROUP_LABEL[group.key]} checks`}>
            {/* Keyed by position as well: the host decides how many runs share a name. */}
            {group.checks.map((check, index) => (
              <CheckRow
                key={`${index}:${check.workflow ?? ''}:${check.name}`}
                check={check}
                openLink={openLink}
              />
            ))}
          </ul>
        </div>
      ))}
      {truncatedNote ? <Quiet>{truncatedNote}</Quiet> : null}
    </Section>
  )
}

function ReviewThreadRow({
  thread,
  openLink
}: {
  thread: PullRequestReviewThread
  openLink: OpenLink
}): React.JSX.Element {
  const first = thread.comments[0] ?? null
  const link = linkClick(first?.url ?? null, openLink)
  const line = reviewThreadLine(thread)
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        <MessageSquareIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate font-medium text-foreground" data-review-thread-path="">
          {thread.path}
        </span>
        {line === null ? null : (
          <span className="shrink-0 text-muted-foreground tabular-nums">:{line}</span>
        )}
        {thread.isOutdated ? (
          <Badge size="sm" variant="outline" data-review-thread-outdated="">
            Outdated
          </Badge>
        ) : null}
        <span className="flex-1" />
        {thread.commentCount > 1 ? (
          <span className="shrink-0 text-muted-foreground tabular-nums">{thread.commentCount}</span>
        ) : null}
      </span>
      {first ? (
        <span className="line-clamp-2 pl-5 text-muted-foreground">
          {first.author ? (
            <span className="font-medium text-foreground/80">{first.author.login} </span>
          ) : null}
          {first.body}
        </span>
      ) : null}
    </>
  )
  const className = 'flex min-w-0 flex-col gap-0.5 px-3 py-1.5 text-xs'
  return (
    <li data-review-thread="">
      {link ? (
        <a
          href={link.href}
          rel="noopener noreferrer"
          onClick={link.onClick}
          className={cn(
            className,
            'outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring'
          )}
          aria-label={`Review thread on ${thread.path}: open on GitHub`}
        >
          {body}
        </a>
      ) : (
        <div className={className}>{body}</div>
      )}
    </li>
  )
}

function ReviewThreadsSection({
  projectId,
  detail,
  openLink
}: {
  projectId: string
  detail: PullRequestDetail
  openLink: OpenLink
}): React.JSX.Element {
  const threads = usePullRequestReviewThreads({
    projectId,
    repository: detail.repository,
    number: detail.number
  })
  const { refresh } = threads
  useEffect(() => {
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])
  const unresolved = unresolvedReviewThreads(threads.threads)
  const answered = !threads.loading && threads.error === null
  return (
    <Section
      name="threads"
      title="Review threads"
      aside={
        answered && unresolved.length > 0 ? (
          <span className="shrink-0 tabular-nums">{unresolved.length}</span>
        ) : null
      }
    >
      {threads.loading && threads.threads.length === 0 ? (
        <Quiet>Reading review threads…</Quiet>
      ) : null}
      {threads.error !== null ? <Quiet>{threads.error}</Quiet> : null}
      {answered && unresolved.length === 0 ? <Quiet>No unresolved review threads</Quiet> : null}
      {unresolved.length > 0 ? (
        <ul aria-label="Unresolved review threads">
          {unresolved.map((thread) => (
            <ReviewThreadRow key={thread.id} thread={thread} openLink={openLink} />
          ))}
        </ul>
      ) : null}
      {threads.truncated ? <Quiet>Some review threads were not read.</Quiet> : null}
    </Section>
  )
}

export function ChecksTab({ projectId }: { projectId: string }): React.JSX.Element {
  const entry = useCurrentPullRequestStore((state) =>
    selectProjectCurrentPullRequest(state, projectId)
  )
  const view = pullRequestHeaderView(entry)
  const note = noPullRequestNote(view)
  const openLink = usePullRequestLinkOpener(openPullRequestOnGitHub)
  return (
    <div className="flex flex-col py-1" data-checks-tab="">
      {note ? (
        <div
          className="mx-3 my-1 flex items-start gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-2 text-xs"
          data-checks-no-pull-request=""
        >
          <GitPullRequestArrowIcon
            aria-hidden
            className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
          />
          <span className="min-w-0">
            <span className="block font-medium text-foreground">{note.title}</span>
            <span className="block text-muted-foreground">{note.detail}</span>
          </span>
        </div>
      ) : null}
      <GitStatusSection projectId={projectId} />
      {view.kind === 'loading' ? <Quiet>Reading pull request…</Quiet> : null}
      {view.kind === 'pull_request' ? (
        <>
          <ChecksSection detail={view.pullRequest} openLink={openLink} />
          <ReviewThreadsSection
            key={`${view.pullRequest.repository}#${view.pullRequest.number}`}
            projectId={projectId}
            detail={view.pullRequest}
            openLink={openLink}
          />
        </>
      ) : null}
    </div>
  )
}
