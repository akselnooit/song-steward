import { useEffect } from 'react'
import { Navigate, Outlet } from 'react-router-dom'
import { refreshSession, useSession } from '../lib/session'
import { SongOverlayProvider } from '../contexts/SongOverlayContext'
import { SongOverlay } from './SongOverlay'
import { SyncIndicator } from './SyncIndicator'

export function ProtectedRoute() {
  const user = useSession()

  useEffect(() => { refreshSession() }, [])

  if (user === undefined) return <div className="app" />
  if (!user) return <Navigate to="/login" replace />
  return (
    <SongOverlayProvider>
      <SyncIndicator />
      <Outlet />
      <SongOverlay />
    </SongOverlayProvider>
  )
}
