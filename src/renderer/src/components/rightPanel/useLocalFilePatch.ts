/**
 * Reads one changed file's patch from main when the panel opens the file,
 * and again on `retry`. Only the latest read's answer is kept: one that
 * arrives after the file was closed or read again is dropped.
 */
import { useCallback, useEffect, useState } from 'react'

import type { DesktopBridge } from '@shared/contracts'
import { ipcErrorMessage } from '@renderer/projectsStore'
import type { LocalFilePatchAnswer } from './changeDiff.logic'

const UNAVAILABLE = 'File changes are only available in the desktop app.'

function readDesktopBridge(): Partial<Pick<DesktopBridge, 'getLocalFilePatch'>> | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
}

export function useLocalFilePatch(
  projectId: string,
  path: string
): LocalFilePatchAnswer & { readonly retry: () => void } {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<(LocalFilePatchAnswer & { key: string }) | null>(null)
  const key = `${projectId}\u0000${path}\u0000${attempt}`

  useEffect(() => {
    let current = true
    const getLocalFilePatch = readDesktopBridge()?.getLocalFilePatch
    const read = getLocalFilePatch
      ? getLocalFilePatch({ projectId, path })
      : Promise.reject(new Error(UNAVAILABLE))
    read.then(
      (response) => {
        if (current) setSettled({ key, response, loadError: null })
      },
      (cause: unknown) => {
        if (current) setSettled({ key, response: null, loadError: ipcErrorMessage(cause) })
      }
    )
    return () => {
      current = false
    }
  }, [key, path, projectId])

  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  const answer = settled?.key === key ? settled : null
  return { response: answer?.response ?? null, loadError: answer?.loadError ?? null, retry }
}
