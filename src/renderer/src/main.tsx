import './index.css'
// Applies the stored theme palette on module load, before the first React render.
import './hooks/useTheme'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
