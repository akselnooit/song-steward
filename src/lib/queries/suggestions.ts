import { useMemo } from 'react'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocationFilter } from '../../hooks/useLocationFilter'
import { db } from '../db'
import { todayStr } from '../dates'
import { calendarStart, openSuggestions } from '../suggestions'
import { qk } from './keys'
import { useServices } from './services'
import type { ServiceSuggestion, ServiceWithRefs } from '../types'

export const suggestionsQuery = queryOptions({
  queryKey: qk.suggestions(),
  queryFn: async () => {
    const { data, error } = await db
      .from('service_suggestions')
      .select('key, date, start_time, title, location_id, category_id, location:locations(id, name), category:service_categories(id, name)')
      .order('date')
      .order('start_time')
    if (error) throw error
    return data as unknown as ServiceSuggestion[]
  },
  staleTime: 1000 * 60 * 5,
})
export const useSuggestions = () => useQuery(suggestionsQuery)

/**
 * Propozycje, których nikt jeszcze nie przyjął, w wybranej lokalizacji albo we wszystkich. Pusto, dopóki
 * nie znamy nabożeństw, bo inaczej przyjęte propozycje mignęłyby na ekranie drugi raz.
 */
export function useOpenSuggestions(everywhere = false): ServiceSuggestion[] {
  const [chosen] = useLocationFilter()
  const locationId = everywhere ? undefined : chosen
  const { data: suggestions } = useSuggestions()
  const { data: services } = useServices()
  const today = todayStr()
  return useMemo(
    () => suggestions && services ? openSuggestions(suggestions, services, { today, locationId }) : [],
    [suggestions, services, today, locationId],
  )
}

/** Odpowiedź na „W kalendarzu jest teraz…": przenosi nabożeństwo albo zostawia je i więcej nie pyta. */
export function useAnswerMove() {
  const qc = useQueryClient()
  return useMutation({
    meta: { failed: 'Nie zmieniono godziny nabożeństwa' },
    mutationFn: async ({ service, event, move }: { service: ServiceWithRefs; event: ServiceSuggestion; move: boolean }) => {
      const patch = { calendar_start: calendarStart(event), ...(move && { date: event.date, start_time: event.start_time }) }
      const { error } = await db.from('services').update(patch).eq('id', service.id)
      if (error) throw error
    },
    onMutate: async ({ service, event, move }) => {
      const keys = [qk.servicesAll(), ['service', service.id]]
      for (const queryKey of keys) await qc.cancelQueries({ queryKey })
      const lists = qc.getQueriesData<ServiceWithRefs[]>({ queryKey: qk.servicesAll() })
      const one = qc.getQueryData<ServiceWithRefs>(['service', service.id])
      const change = (s: ServiceWithRefs): ServiceWithRefs => s.id !== service.id ? s
        : { ...s, calendar_start: calendarStart(event), ...(move && { date: event.date, start_time: event.start_time }) }
      qc.setQueriesData<ServiceWithRefs[]>({ queryKey: qk.servicesAll() }, old => old?.map(change))
      if (one) qc.setQueryData(['service', service.id], change(one))
      return { lists, one }
    },
    onError: (_err, { service }, ctx) => {
      ctx?.lists.forEach(([key, data]) => qc.setQueryData(key, data))
      if (ctx?.one) qc.setQueryData(['service', service.id], ctx.one)
    },
    onSettled: (_data, _err, { service }) => {
      qc.invalidateQueries({ queryKey: qk.servicesAll() })
      qc.invalidateQueries({ queryKey: ['service', service.id] })
    },
  })
}
