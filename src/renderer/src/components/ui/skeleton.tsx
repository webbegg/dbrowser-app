// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@renderer/lib/utils'

// A skeleton's width and height are its content, so consumers size it through
// className (the lint contract allows layout there). Its shape is not.
const skeletonVariants = cva('bg-muted-foreground/15 motion-safe:animate-skeleton', {
  variants: {
    shape: {
      block: 'rounded-sm',
      card: 'rounded-lg',
      pill: 'rounded-full'
    }
  },
  defaultVariants: { shape: 'block' }
})

function Skeleton({
  className,
  shape,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof skeletonVariants>) {
  return (
    <div className={cn(skeletonVariants({ shape }), className)} data-slot="skeleton" {...props} />
  )
}

export { Skeleton }
