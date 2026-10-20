// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import './index.css'
// Applies the stored theme palette on module load, before the first React render.
import './hooks/useTheme'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createHashHistory, RouterProvider } from '@tanstack/react-router'

import { isElectron } from './lib/env'
import {
  syncDocumentElectronPlatformClasses,
  syncDocumentWindowControlsOverlayClass
} from './lib/windowControlsOverlay'
import { getRouter } from './router'

// Electron loads the app from a file-backed shell, so hash history avoids path resolution issues.
const history = createHashHistory()

const router = getRouter(history)

if (isElectron) {
  syncDocumentElectronPlatformClasses(navigator.platform)
  syncDocumentWindowControlsOverlayClass()
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>
)
