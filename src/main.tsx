import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import { QueryClient } from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { router } from './router'
import { UpdateBanner } from './components/UpdateBanner'
import { applyTheme, savedTheme } from './hooks/useTheme'
import { forgetCopy, KEEP, persistOptions } from './lib/offline'
import { whenUserLeaves } from './lib/session'
import './index.css'

applyTheme(savedTheme())

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      gcTime: KEEP,
      retry: 1,
    },
  },
})

whenUserLeaves(() => { forgetCopy(queryClient) })

if (import.meta.env.PROD) navigator.serviceWorker?.register('/sw.js').catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
      <div className="app">
        <RouterProvider router={router} />
        <UpdateBanner />
      </div>
    </PersistQueryClientProvider>
  </StrictMode>,
)
