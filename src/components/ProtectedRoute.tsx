import { useEffect } from 'react'
import { Navigate, Outlet } from 'react-router-dom'
import { refreshSession, useSession } from '../lib/session'
import { SongOverlayProvider } from '../contexts/SongOverlayContext'
import { SongOverlay } from './SongOverlay'
import { SyncIndicator } from './SyncIndicator'
import { useOfflineCopy } from '../hooks/useOfflineCopy'

/** Osobny element, żeby kopia ruszała dopiero po zalogowaniu. */
function OfflineCopy() {
  useOfflineCopy()
  return null
}

export function ProtectedRoute() {
  const user = useSession()

  useEffect(() => { refreshSession() }, [])

  if (user === undefined) return <div className="app" />
  if (!user || user === 'pending') return <Navigate to="/login" replace />
  return (
    <SongOverlayProvider>
      <OfflineCopy />
      <SyncIndicator />
      <Outlet />
      <SongOverlay />
    </SongOverlayProvider>
  )
}
