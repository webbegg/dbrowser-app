import { createFileRoute, redirect } from '@tanstack/react-router'

import { DesignSystemShowcase } from '@renderer/components/DesignSystemShowcase'
import { WorkspacePage } from '@renderer/components/WorkspacePage'

export const Route = createFileRoute('/design-system')({
  // Development-only preview; production builds send it home.
  beforeLoad: () => {
    if (!import.meta.env.DEV) {
      throw redirect({ to: '/', replace: true })
    }
  },
  component: DesignSystemRoute
})

function DesignSystemRoute(): React.JSX.Element {
  return (
    <WorkspacePage title="Design system">
      <DesignSystemShowcase />
    </WorkspacePage>
  )
}
