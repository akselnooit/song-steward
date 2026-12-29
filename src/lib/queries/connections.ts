import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api'
import type { Connection, LogEntry } from '../connections'
import { qk } from './keys'

/** Swoje dostępy albo, dla administratora, dostępy całego zespołu. */
export function useConnections(everyone: boolean) {
  return useQuery({
    queryKey: [...qk.connections(), everyone],
    queryFn: () => api<{ address: string; connections: Connection[] }>(`connections${everyone ? '?everyone=true' : ''}`),
    staleTime: 0,
  })
}

/** Dziennik jednego dostępu, a bez wskazania całego zespołu (tylko administrator). */
export function useConnectionLog(connection?: string) {
  return useInfiniteQuery({
    queryKey: [...qk.connectionLog(), connection ?? 'everyone'],
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams(connection ? { connection } : { everyone: 'true' })
      if (pageParam) query.set('before', String(pageParam))
      return api<{ entries: LogEntry[]; more: boolean }>(`connections/log?${query}`)
    },
    initialPageParam: 0,
    getNextPageParam: page => page.more ? page.entries[page.entries.length - 1]?.id : undefined,
    staleTime: 0,
  })
}

/** Odcina jeden dostęp, a bez wskazania wszystkie własne. Bez optymistycznego UI: ekran ma pokazać tylko to, co serwer potwierdził. */
export function useEndConnection() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id?: string) => api(`connections${id ? `/${id}` : ''}`, undefined, 'DELETE'),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.connections() }),
  })
}
