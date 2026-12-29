import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import type { Query, QueryClient } from '@tanstack/react-query'
import type { PersistQueryClientOptions } from '@tanstack/react-query-persist-client'
import { compareServices, todayStr } from './dates'
import { collectionsQuery, tagCategoriesQuery, tagsQuery } from './queries/dictionaries'
import { serviceQuery, serviceSongsQuery, servicesQuery } from './queries/services'
import { eventsQuery } from './queries/events'
import { songsForSearchQuery } from './queries/songs'
import { suggestionsQuery } from './queries/suggestions'

// Kopia danych w telefonie: śpiewnik, tagi i nabożeństwa widać bez zasięgu.
// Zapisy nadal wymagają sieci. Kopia znika przy wylogowaniu.

const DAY = 1000 * 60 * 60 * 24

/** Tyle żyje kopia. Dane w pamięci muszą żyć co najmniej tyle samo, bo kopia to ich odbicie. */
export const KEEP = 14 * DAY

/** Pierwszy człon klucza zapytania. Kont, zaproszeń i moderacji celowo tu nie ma. */
const KEPT = new Set<unknown>([
  'collections', 'locations', 'service-categories', 'worship-leaders', 'tag-categories', 'tags',
  'songs-for-search', 'song', 'song-history', 'sung-service-songs', 'top-sung',
  'services', 'service', 'service-suggestions', 'events', 'service-songs', 'service-song-counts', 'today-service-songs',
])

// ── Pamięć telefonu (IndexedDB) ──────────────────────────────────

let database: Promise<IDBDatabase> | undefined

const openDatabase = () => database ??= new Promise((resolve, reject) => {
  const request = indexedDB.open('song-steward', 1)
  request.onupgradeneeded = () => request.result.createObjectStore('copy')
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

async function store<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const db = await openDatabase()
    return await new Promise<T>((resolve, reject) => {
      const request = work(db.transaction('copy', mode).objectStore('copy'))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } catch {
    return undefined   // tryb prywatny albo brak miejsca: aplikacja działa dalej, tylko bez kopii
  }
}

/** Safari potrafi nie odpowiedzieć na otwarcie bazy. Bez limitu aplikacja czekałaby na kopię bez końca. */
const atMost = <T>(ms: number, work: Promise<T>) =>
  Promise.race([work, new Promise<undefined>(resolve => setTimeout(resolve, ms, undefined))])

const persister = createAsyncStoragePersister({
  key: 'queries',
  throttleTime: 2000,
  storage: {
    getItem: async key => (await atMost(1500, store<string>('readonly', s => s.get(key)))) ?? null,
    setItem: (key, value) => store('readwrite', s => s.put(value, key)),
    removeItem: async key => { await store('readwrite', s => s.delete(key)) },
  },
})

export const persistOptions: Omit<PersistQueryClientOptions, 'queryClient'> = {
  persister,
  maxAge: KEEP,
  // Podnieś, gdy zmieni się kształt danych któregoś z zapytań wyżej: stara kopia zostanie pominięta.
  buster: '5',
  dehydrateOptions: {
    // Liczy się to, czy są dane, a nie czy ostatnie odświeżenie się udało: bez zasięgu właśnie się nie udaje.
    shouldDehydrateQuery: (query: Query) => query.state.data !== undefined && KEPT.has(query.queryKey[0]),
    shouldDehydrateMutation: () => false,
  },
}

export async function forgetCopy(qc?: QueryClient) {
  qc?.clear()
  await persister.removeClient()
}

/**
 * Dociąga w tle to, co ma być pod ręką bez zasięgu, nawet jeśli nikt tego dziś nie otwierał:
 * cały śpiewnik (najwyżej dwa razy dziennie, bo to największe zapytanie) i najbliższe zestawy.
 */
export async function fillCopy(qc: QueryClient, locationId?: string) {
  await qc.prefetchQuery({ ...songsForSearchQuery, staleTime: DAY / 2 })
  await Promise.all([qc.prefetchQuery(collectionsQuery), qc.prefetchQuery(tagsQuery), qc.prefetchQuery(tagCategoriesQuery)])
  await Promise.all([qc.prefetchQuery(servicesQuery(locationId)), qc.prefetchQuery(suggestionsQuery), qc.prefetchQuery(eventsQuery)])
  const today = todayStr()
  const next = (qc.getQueryData(servicesQuery(locationId).queryKey) ?? []).filter(s => s.date >= today).sort(compareServices).slice(0, 3)
  for (const { id } of next) {
    await qc.prefetchQuery(serviceQuery(id))
    await qc.prefetchQuery({ ...serviceSongsQuery(id), staleTime: 1000 * 60 })
  }
}
