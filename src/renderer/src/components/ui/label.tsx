// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
'use client'

import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'

import { cn } from '@renderer/lib/utils'

function Label({ className, render, ...props }: useRender.ComponentProps<'label'>) {
  const defaultProps = {
    className: cn(
      'inline-flex items-center gap-2 text-base/4.5 sm:text-sm/4 font-medium text-foreground',
      className
    ),
    'data-slot': 'label'
  }

  return useRender({
    defaultTagName: 'label',
    props: mergeProps<'label'>(defaultProps, props),
    render
  })
}

export { Label }
