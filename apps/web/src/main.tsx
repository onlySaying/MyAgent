import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { startUpdateCheck } from './update-check'

const Screen =
  location.pathname.replace(/\/$/, '') === '/workboard'
    ? lazy(() => import('./shared-work/Workboard'))
    : lazy(() => import('./App'))

startUpdateCheck()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>
      <Screen />
    </Suspense>
  </StrictMode>,
)
