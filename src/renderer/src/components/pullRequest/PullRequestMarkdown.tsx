// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * A pull request body as GitHub-flavored Markdown. Upstream renders bodies
 * through its chat Markdown with media players and signed GitHub asset URLs;
 * dbrowser keeps the rendering and the `.chat-markdown` styles only.
 *
 * Raw HTML in the body is dropped rather than rendered (`skipHtml`, and no
 * rehype-raw), so nothing a body author writes becomes an element or a
 * handler. Links go through `markdownLinkTarget`: only absolute http(s) links
 * stay links, and a click opens them outside the app window. Images show as a
 * link to the image: the window's content policy does not load remote images,
 * and loading them would tell their host who read the body.
 */
import { createContext, useContext, useMemo, type MouseEvent, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { cn } from '../../lib/utils'
import { ipcErrorMessage } from '../../projectsStore'
import { toastManager } from '../ui/toast'
import {
  markdownLinkTarget,
  openInSystemBrowser,
  openMarkdownLink,
  type MarkdownLinkTarget
} from './pullRequestMarkdown.logic'

interface MarkdownLinkContext {
  readonly open: (target: MarkdownLinkTarget) => void
  /** Inside a link already, where another anchor would nest. */
  readonly insideLink: boolean
}

const LinkContext = createContext<MarkdownLinkContext>({
  open: () => undefined,
  insideLink: false
})

const REMARK_PLUGINS = [remarkGfm]

/** Only links that `markdownLinkTarget` accepts keep their URL in the rendered tree. */
function transformUrl(url: string): string | undefined {
  return markdownLinkTarget(url)?.url
}

function MarkdownAnchor({
  target,
  children,
  ...rest
}: {
  target: MarkdownLinkTarget
  children: ReactNode
  'data-markdown-image-link'?: true
}): React.JSX.Element {
  const context = useContext(LinkContext)
  const onClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    event.preventDefault()
    context.open(target)
  }
  return (
    <a href={target.url} rel="noopener noreferrer" onClick={onClick} {...rest}>
      <LinkContext value={{ ...context, insideLink: true }}>{children}</LinkContext>
    </a>
  )
}

function LinkElement({ href, children }: { href?: string; children?: ReactNode }): ReactNode {
  const target = markdownLinkTarget(href)
  if (target === null) return <span>{children}</span>
  return <MarkdownAnchor target={target}>{children}</MarkdownAnchor>
}

function ImageElement({ src, alt }: { src?: string | Blob; alt?: string }): React.JSX.Element {
  const { insideLink } = useContext(LinkContext)
  const label = `Image: ${alt && alt.trim().length > 0 ? alt.trim() : 'untitled'}`
  const target = typeof src === 'string' ? markdownLinkTarget(src) : null
  if (target === null || insideLink) return <span>{label}</span>
  return (
    <MarkdownAnchor target={target} data-markdown-image-link>
      {label}
    </MarkdownAnchor>
  )
}

const COMPONENTS: Components = {
  a: ({ href, children }) => <LinkElement href={href}>{children}</LinkElement>,
  img: ({ src, alt }) => <ImageElement src={src} alt={alt} />
}

export function PullRequestMarkdown({
  text,
  onOpenGitHub,
  className
}: {
  text: string
  /** The pull request opener; main allows `https://github.com/` pages only. */
  onOpenGitHub: (url: string) => Promise<void>
  className?: string
}): React.JSX.Element {
  const context = useMemo(
    (): MarkdownLinkContext => ({
      insideLink: false,
      open: (target) => {
        openMarkdownLink(target, {
          openGitHub: onOpenGitHub,
          openExternal: openInSystemBrowser
        }).catch((cause: unknown) => {
          toastManager.add({
            type: 'error',
            title: 'Could not open the link',
            description: ipcErrorMessage(cause)
          })
        })
      }
    }),
    [onOpenGitHub]
  )
  return (
    <div className={cn('chat-markdown min-w-0 text-sm leading-relaxed break-words', className)}>
      <LinkContext value={context}>
        <Markdown
          remarkPlugins={REMARK_PLUGINS}
          skipHtml
          urlTransform={transformUrl}
          components={COMPONENTS}
        >
          {text}
        </Markdown>
      </LinkContext>
    </div>
  )
}
