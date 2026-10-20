import { createFileRoute, useNavigate } from '@tanstack/react-router'

import { WelcomeWizard } from '@renderer/components/onboarding/WelcomeWizard'
import { isElectron } from '@renderer/lib/env'
import { requestAddProjectAfterOnboarding } from '@renderer/onboarding/pendingAddProject'

export const Route = createFileRoute('/welcome')({
  component: WelcomeRoute
})

/** Setup wizard over a bare backdrop; visiting `/welcome` again re-runs setup. */
function WelcomeRoute(): React.JSX.Element {
  const navigate = useNavigate()
  return (
    <main className="relative h-dvh min-h-0 bg-background">
      {/* Keeps the hidden-titlebar window draggable while the shell is not mounted. */}
      {isElectron ? (
        <div className="drag-region absolute inset-x-0 top-0 h-[52px]" aria-hidden />
      ) : null}
      <WelcomeWizard
        onDone={async ({ addProject }) => {
          if (addProject) requestAddProjectAfterOnboarding()
          await navigate({ to: '/', replace: true })
        }}
      />
    </main>
  )
}
