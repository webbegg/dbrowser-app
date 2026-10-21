/**
 * Follows a link from a pull request (its body, a check's page) the way
 * `markdownLinkTarget` decided: github.com pages through the pull request
 * opener, other http(s) pages in the system browser. A failure becomes a toast
 * rather than an unhandled rejection.
 */
import { useCallback } from 'react'

import { ipcErrorMessage } from '../../projectsStore'
import { toastManager } from '../ui/toast'
import {
  openInSystemBrowser,
  openMarkdownLink,
  type MarkdownLinkTarget
} from './pullRequestMarkdown.logic'

export function usePullRequestLinkOpener(
  openGitHub: (url: string) => Promise<void>
): (target: MarkdownLinkTarget) => void {
  return useCallback(
    (target: MarkdownLinkTarget) => {
      openMarkdownLink(target, { openGitHub, openExternal: openInSystemBrowser }).catch(
        (cause: unknown) => {
          toastManager.add({
            type: 'error',
            title: 'Could not open the link',
            description: ipcErrorMessage(cause)
          })
        }
      )
    },
    [openGitHub]
  )
}
