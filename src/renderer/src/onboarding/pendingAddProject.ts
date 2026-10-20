/**
 * One-shot hand-off from the welcome wizard to the app shell. The wizard
 * renders outside the shell, so the command palette that owns the
 * add-project view is not mounted yet when the wizard finishes; the shell
 * consumes this flag after it mounts and opens the palette then.
 */
let pending = false

export function requestAddProjectAfterOnboarding(): void {
  pending = true
}

export function consumePendingAddProject(): boolean {
  const value = pending
  pending = false
  return value
}
