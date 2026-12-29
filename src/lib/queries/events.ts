import { useMemo } from 'react'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { db } from '../db'
import { gathering } from '../events'
import { qk } from './keys'
import { useServices } from './services'
import { useOpenSuggestions } from './suggestions'
import type { ChurchEvent } from '../types'

export const eventsQuery = queryOptions({
  queryKey: qk.events(),
  queryFn: async () => {
    const { data, error } = await db.from('events').select('key, name, starts_on, ends_on, location_ids').order('starts_on')
    if (error) throw error
    return data as ChurchEvent[]
  },
  staleTime: 1000 * 60 * 5,
})

/** Wydarzenia, które mają co najmniej dwa nabożeństwa, licząc propozycje z kalendarza. */
export function useEvents(): ChurchEvent[] {
  const { data: events } = useQuery(eventsQuery)
  const { data: services } = useServices()
  const suggestions = useOpenSuggestions(true)
  return useMemo(() => gathering(events ?? [], [...(services ?? []), ...suggestions]), [events, services, suggestions])
}
