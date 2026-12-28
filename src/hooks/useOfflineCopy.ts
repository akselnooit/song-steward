import { useEffect } from 'react'
import { useIsRestoring, useQueryClient } from '@tanstack/react-query'
import { fillCopy } from '../lib/offline'
import { useLocationFilter } from './useLocationFilter'

/** Chwilę po otwarciu, żeby nie zabierać łącza ekranowi, na który ktoś czeka. */
export function useOfflineCopy() {
  const qc = useQueryClient()
  const restoring = useIsRestoring()
  const [locationId] = useLocationFilter()
  useEffect(() => {
    if (restoring) return
    const timer = setTimeout(() => { fillCopy(qc, locationId).catch(() => {}) }, 3000)
    return () => clearTimeout(timer)
  }, [qc, restoring, locationId])
}
