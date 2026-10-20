// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import type { ComponentPropsWithoutRef } from 'react'

import { cn } from '../lib/utils'

export type WorkspacePageWidth = 'readable' | 'wide' | 'expanded'

const WIDTH_CLASS: Record<WorkspacePageWidth, string> = {
  readable: 'max-w-4xl',
  wide: 'max-w-5xl',
  expanded: 'max-w-6xl'
}

/** Shared content frame for workspace pages. */
export function WorkspacePageContainer({
  width = 'readable',
  className,
  ...props
}: ComponentPropsWithoutRef<'div'> & { readonly width?: WorkspacePageWidth }) {
  return (
    <div
      className={cn(
        'mx-auto flex w-full flex-col gap-6 px-5 pt-6 pb-12 sm:px-6',
        WIDTH_CLASS[width],
        className
      )}
      {...props}
    />
  )
}
