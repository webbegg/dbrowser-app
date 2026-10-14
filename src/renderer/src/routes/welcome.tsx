import { createFileRoute } from '@tanstack/react-router'
import { SparklesIcon } from 'lucide-react'

import { WorkspacePage } from '@renderer/components/WorkspacePage'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@renderer/components/ui/empty'

export const Route = createFileRoute('/welcome')({
  component: WelcomeRoute
})

// Placeholder for the onboarding wizard (agent detection, first project).
function WelcomeRoute(): React.JSX.Element {
  return (
    <WorkspacePage title="Welcome" contentClassName="min-h-full justify-center">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SparklesIcon />
          </EmptyMedia>
          <EmptyTitle>Welcome to dbrowser</EmptyTitle>
          <EmptyDescription>Setup steps for your coding agents and first project.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </WorkspacePage>
  )
}
