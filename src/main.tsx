import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { registerServiceWorker } from './push'
import { ShareView } from './components/ShareView'

// /s/<token>: enlace temporal público (sin cuenta).
const shared = /^\/s\/([\w-]+)\/?$/.exec(window.location.pathname)?.[1]
if (!shared) registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {shared ? <ShareView token={shared} /> : <App />}
  </StrictMode>,
)
