/**
 * The header's Merge button: squash-merges the pull request on screen at the
 * head it shows, then reads the branch again past main's cache so the header
 * says "Merged". Failing or running checks ask first; a refusal shows
 * GitHub's reason in a dialog and leaves the header as GitHub has it.
 */
import { GitMergeIcon, LoaderCircleIcon } from 'lucide-react'
import { useState } from 'react'

import type { PullRequestDetail } from '@shared/contracts/pullRequestDetail'
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle
} from '@renderer/components/ui/alert-dialog'
import { Button } from '@renderer/components/ui/button'
import {
  selectProjectCurrentPullRequest,
  useCurrentPullRequestStore
} from '@renderer/currentPullRequestStore'
import { ipcErrorMessage } from '@renderer/projectsStore'
import { pullRequestMergeAction } from './mergeButton.logic'
import type { PullRequestMergeStatus } from './pullRequestHeader.logic'

const UNAVAILABLE = 'Merging is only available in the desktop app.'

/** Reads the branch again past main's cache, after any read that started before the merge landed. */
async function readAfterMerge(projectId: string): Promise<void> {
  const store = useCurrentPullRequestStore.getState()
  if (selectProjectCurrentPullRequest(store, projectId).loading) await store.refresh(projectId)
  await useCurrentPullRequestStore.getState().refresh(projectId, { force: true })
}

export function MergeButton({
  pullRequest,
  status
}: {
  pullRequest: PullRequestDetail
  status: PullRequestMergeStatus
}): React.JSX.Element {
  const [confirming, setConfirming] = useState(false)
  const [merging, setMerging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const action = pullRequestMergeAction(status, pullRequest.number)
  const { projectId, number } = pullRequest

  const merge = async (): Promise<void> => {
    setMerging(true)
    try {
      const mergePullRequest = window.desktopBridge?.mergePullRequest
      if (!mergePullRequest) throw new Error(UNAVAILABLE)
      const response = await mergePullRequest({
        projectId,
        repository: pullRequest.repository,
        number,
        headSha: pullRequest.headSha
      })
      if (!response.ok) setError(response.error.message)
    } catch (cause) {
      setError(ipcErrorMessage(cause))
    } finally {
      // Merged or refused, the header shows what GitHub has now (a refusal may mean the head moved).
      await readAfterMerge(projectId)
      setMerging(false)
    }
  }

  const onClick = (): void => {
    if (merging || action.kind === 'disabled') return
    if (action.kind === 'confirm') setConfirming(true)
    else void merge()
  }

  return (
    <>
      <Button
        size="xs"
        variant={status === 'ready' ? 'default' : 'outline'}
        className="[-webkit-app-region:no-drag]"
        disabled={merging || action.kind === 'disabled'}
        title={action.kind === 'disabled' ? action.reason : `Squash and merge #${number} on GitHub`}
        onClick={onClick}
        data-merge-button=""
      >
        {merging ? (
          <LoaderCircleIcon aria-hidden className="animate-spin" />
        ) : (
          <GitMergeIcon aria-hidden />
        )}
        {merging ? 'Merging…' : 'Merge'}
      </Button>
      {action.kind === 'confirm' ? (
        <AlertDialog open={confirming} onOpenChange={setConfirming}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{action.title}</AlertDialogTitle>
              <AlertDialogDescription>{action.description}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="ghost" />}>Cancel</AlertDialogClose>
              <Button
                variant="destructive"
                onClick={() => {
                  setConfirming(false)
                  void merge()
                }}
              >
                Merge anyway
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      ) : null}
      <AlertDialog
        open={error !== null}
        onOpenChange={(open) => {
          if (!open) setError(null)
        }}
      >
        <AlertDialogPopup data-merge-error="">
          <AlertDialogHeader>
            <AlertDialogTitle>{`Could not merge #${number}`}</AlertDialogTitle>
            <AlertDialogDescription>{error}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button />}>OK</AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  )
}
