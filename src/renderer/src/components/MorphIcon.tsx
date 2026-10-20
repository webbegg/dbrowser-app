// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { MorphIcon as BaseMorphIcon, type MorphIconProps } from 'morphicons/react'

/** Renders `lucide` icon data and morphs between shapes when `icon` changes. */
export function MorphIcon({ reducedMotion = 'user', ...props }: MorphIconProps) {
  return <BaseMorphIcon reducedMotion={reducedMotion} {...props} />
}
