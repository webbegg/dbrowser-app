// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
export type ResponsiveSidebarState = 'expanded' | 'collapsed'

export function resolveSidebarState(input: {
  isMobile: boolean
  open: boolean
  openMobile: boolean
}): ResponsiveSidebarState {
  return (input.isMobile ? input.openMobile : input.open) ? 'expanded' : 'collapsed'
}
