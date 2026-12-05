import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { registerServiceWorker } from './push'
import { ShareView } from './components/ShareView'
import { PrivacyPage, TermsPage } from './components/Legal'
import { ResetPasswordPage } from './components/AuthScreen'

// /s/<token>: enlace temporal público (sin cuenta).
const shared = /^\/s\/([\w-]+)\/?$/.exec(window.location.pathname)?.[1]
if (!shared) registerServiceWorker()
const page = (() => {
  const p = window.location.pathname.replace(/\/$/, '')
  if (shared) return <ShareView token={shared} />
  if (p === '/privacidad') return <PrivacyPage />
  if (p === '/terminos') return <TermsPage />
  if (p === '/restablecer') return <ResetPasswordPage />
  return <App />
})()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {page}
  </StrictMode>,
)
