import { useSyncExternalStore } from 'react'

import { currentWindowWidth } from '@renderer/workspaceLayoutStore'

function subscribe(onChange: () => void): () => void {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

/** The window's inner width in pixels, following resizes live. */
export function useWindowWidth(): number {
  return useSyncExternalStore(subscribe, currentWindowWidth, currentWindowWidth)
}
