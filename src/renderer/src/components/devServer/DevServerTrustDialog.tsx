/**
 * Asks the user to trust a project before dbrowser runs its commands for
 * the first time, listing the exact command lines main will run. Trust is
 * remembered per project folder.
 */
import type { DevServerPlan } from '@shared/contracts/devServer'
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
import { trustPromptCommands } from '@renderer/devServerStore.logic'

export function DevServerTrustDialog({
  open,
  onOpenChange,
  projectTitle,
  plan,
  onTrust
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectTitle: string
  plan: DevServerPlan | null
  onTrust: () => void
}): React.JSX.Element {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{`Trust ${projectTitle}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            dbrowser will run these commands in the project folder. Package scripts and dependencies
            can run any code on your computer, so only trust projects you know.
          </AlertDialogDescription>
          {plan ? (
            <ul className="mt-2 flex flex-col gap-2 text-left">
              {trustPromptCommands(plan).map(({ command, note }) => (
                <li key={command} className="flex flex-col gap-1">
                  <code className="rounded-md bg-muted px-2 py-1 font-mono text-foreground text-xs">
                    {command}
                  </code>
                  <span className="text-muted-foreground text-xs">{note}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>Cancel</AlertDialogClose>
          <Button disabled={!plan} onClick={onTrust}>
            Trust and run
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  )
}
