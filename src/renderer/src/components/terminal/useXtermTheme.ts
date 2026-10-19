import type { ITheme } from '@xterm/xterm'
import { useMemo } from 'react'

import { useTheme } from '@renderer/hooks/useTheme'
import { resolveTerminalTheme } from './terminalTheme'

/** The palette's terminal colors for the current theme, kept live. */
export function useXtermTheme(): ITheme {
  const { theme, resolvedTheme } = useTheme()
  return useMemo(() => resolveTerminalTheme(theme, resolvedTheme), [theme, resolvedTheme])
}
