import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@pactor-app/ui/styles.css'
import '@pactor-app/blocks/styles.css'
import '@pactor-app/chart/styles.css'
import '@pactor-app/appearance/styles.css'
import './styles.css'
import { loadRuntimeCookieNames } from '@comlino/ui-modules'
import { App } from './host/App.js'

// The module owns page routes under /console; root lands on the dashboard.
if (typeof window !== 'undefined' && window.location.pathname === '/') {
  window.history.replaceState(null, '', '/console')
}

void loadRuntimeCookieNames().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
})
