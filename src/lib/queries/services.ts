import { useMemo } from 'react'
import { queryOptions, useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { db } from '../db'
import { useLocationFilter } from '../../hooks/useLocationFilter'
import { todayStr } from '../dates'
import { qk } from './keys'
import { quietRetry } from './writes'
import type { ServiceWithRefs, ServiceSongWithSong, SongWithCollection, TopSungRow } from '../types'
import type { CreateServiceInput, UpdateServiceInput, AddServiceSongInput, MarkSongSungInput } from '../schemas'
import type { Location, ServiceCategory, WorshipLeader } from '../types'

// Każda zmiana w `service_songs` dotyka tych samych czterech miejsc. `song-history`
// jest tu kluczowe — bez niego „Historia śpiewania" w SongOverlay wisiała nieaktualna
// do 5 minut (staleTime useSongHistory) po dodaniu pieśni do zaśpiewanych.
function invalidateServiceSongQueries(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: ['service-songs'] })
  qc.invalidateQueries({ queryKey: ['service-song-counts'] })
  qc.invalidateQueries({ queryKey: ['today-service-songs'] })
  qc.invalidateQueries({ queryKey: ['song-history'] })
  qc.invalidateQueries({ queryKey: qk.sungServiceSongs() })
  qc.invalidateQueries({ queryKey: ['top-sung'] })
}

/**
 * Wspólne zasady zapisów na liście pieśni nabożeństwa.
 *
 * Na scenie stuka się szybko, więc zmiana jest na ekranie od razu, a zapisy idą
 * jeden po drugim (`scope`): „zaśpiewana" nie wyprzedzi dodania tej samej pieśni.
 * Dane z serwera pobieramy dopiero po ostatnim z serii, bo wcześniejsza odpowiedź
 * cofnęłaby na ekranie to, co jeszcze czeka na wysłanie. Z tego samego powodu
 * nieudany zapis cofa tylko swoją zmianę, a nie całą listę.
 */
const SERVICE_SONG_WRITES = ['service-songs-write'] as const
const serviceSongWrite = { mutationKey: SERVICE_SONG_WRITES, scope: { id: 'service-songs' }, ...quietRetry }

function refreshAfterLastWrite(qc: QueryClient) {
  if (qc.isMutating({ mutationKey: SERVICE_SONG_WRITES }) === 1) invalidateServiceSongQueries(qc)
}

async function changeServiceSongs(qc: QueryClient, serviceId: string, change: (rows: ServiceSongWithSong[]) => ServiceSongWithSong[]) {
  await qc.cancelQueries({ queryKey: qk.serviceSongs(serviceId) })
  const before = qc.getQueryData<ServiceSongWithSong[]>(qk.serviceSongs(serviceId)) ?? []
  qc.setQueryData<ServiceSongWithSong[]>(qk.serviceSongs(serviceId), old => old && change(old))
  return before
}

function undoServiceSongs(qc: QueryClient, serviceId: string, change: (rows: ServiceSongWithSong[]) => ServiceSongWithSong[]) {
  qc.setQueryData<ServiceSongWithSong[]>(qk.serviceSongs(serviceId), old => old && change(old))
}

/** Gotowy wiersz do pokazania przed odpowiedzią serwera. Pieśń bierzemy z tego, co aplikacja już ma. */
function newRow(qc: QueryClient, row: { id: string; service_id: string; song_id: string; status: 'planned' | 'sung'; song_order: number | null }): ServiceSongWithSong[] {
  const song = qc.getQueryData<SongWithCollection[]>(qk.songsForSearch())?.find(s => s.id === row.song_id)
    ?? qc.getQueryData<SongWithCollection>(qk.songDetail(row.song_id))
  return song ? [{ ...row, added_at: new Date().toISOString(), song }] : []
}

/** Identyfikator nadaje telefon, więc powtórzona próba trafia na własny wiersz zamiast dodać drugi. */
async function insertServiceSong(row: { id: string; service_id: string; song_id: string; status: 'planned' | 'sung'; song_order: number | null }) {
  const { error } = await db.from('service_songs').insert(row)
  if (error && error.code !== '23505') throw error
}

// Wszystkie ZAŚPIEWANE wpisy (tylko `song_id` + `service_id`) — surowiec dla
// statystyk pieśni na ekranie „Pieśni": ile razy i jak dawno. Świadomie liczymy
// to na kliencie, a nie w SQL: zbiór jest mały (rzędu tysiąca wierszy, rośnie
// o ~kilkaset rocznie), a apka i tak trzyma już w pamięci pełną listę pieśni
// i wszystkie `song_tags`. Dzięki temu zmiana filtra lokalizacji czy trybu
// sortowania nie kosztuje ani jednego zapytania. Gdyby zbiór urósł o rząd
// wielkości, to jest miejsce na zamianę na funkcję SQL.
export function useSungServiceSongs() {
  return useQuery({
    queryKey: qk.sungServiceSongs(),
    queryFn: async () => {
      const PAGE = 1000
      let from = 0
      const rows: { song_id: string; service_id: string }[] = []
      for (;;) {
        const { data, error } = await db
          .from('service_songs')
          .select('song_id, service_id')
          .eq('status', 'sung')
          .range(from, from + PAGE - 1)
        if (error) throw error
        rows.push(...(data as { song_id: string; service_id: string }[]))
        if (data.length < PAGE) break
        from += PAGE
      }
      return rows
    },
    staleTime: 1000 * 60 * 5,
  })
}

export const servicesQuery = (locationId?: string) => queryOptions({
  queryKey: qk.services(locationId),
  queryFn: async () => {
    let q = db
      .from('services')
      .select('id, date, start_time, notes, calendar_key, calendar_start, location_id, category_id, worship_leader_id, location:locations(id, name), category:service_categories(id, name), leader:worship_leaders(id, name)')
      // Najnowsze pierwsze, a w obrębie dnia — najpóźniejsze. `created_at`
      // świadomie NIE bierze już udziału: kolejność dodawania wpisów do apki nie
      // mówi nic o kolejności nabożeństw. Od tego jest godzina.
      .order('date', { ascending: false })
      .order('start_time', { ascending: false })
    if (locationId) q = q.eq('location_id', locationId)
    const { data, error } = await q
    if (error) throw error
    return data as unknown as ServiceWithRefs[]
  },
  staleTime: 1000 * 60 * 2,
})
export const useServices = (locationId?: string) => useQuery(servicesQuery(locationId))

export const serviceQuery = (serviceId: string | null) => queryOptions({
  queryKey: ['service', serviceId],
  enabled: !!serviceId,
  queryFn: async () => {
    const { data, error } = await db
      .from('services')
      .select('id, date, start_time, notes, calendar_key, calendar_start, location_id, category_id, worship_leader_id, location:locations(id, name), category:service_categories(id, name), leader:worship_leaders(id, name)')
      .eq('id', serviceId!)
      .single()
    if (error) throw error
    return data as unknown as ServiceWithRefs
  },
})
export const useService = (serviceId: string | null) => useQuery(serviceQuery(serviceId))

export function useUpdateService() {
  const qc = useQueryClient()
  return useMutation({
    meta: { failed: 'Nie zapisano zmian w nabożeństwie' },
    mutationFn: async ({ id, ...patch }: UpdateServiceInput) => {
      const { error } = await db.from('services').update(patch).eq('id', id)
      if (error) throw error
    },
    onMutate: async ({ id, date, start_time, location_id, category_id, worship_leader_id }) => {
      await qc.cancelQueries({ queryKey: ['service', id] })
      const prev = qc.getQueryData<ServiceWithRefs>(['service', id])
      const locations = qc.getQueryData<Location[]>(qk.locations())
      const categories = qc.getQueryData<ServiceCategory[]>(qk.serviceCategories())
      const leaders = qc.getQueryData<WorshipLeader[]>(qk.worshipLeaders())
      const location = locations?.find(l => l.id === location_id)
      const category = categories?.find(c => c.id === category_id)
      const leader = worship_leader_id ? (leaders?.find(l => l.id === worship_leader_id) ?? null) : null
      if (prev && location && category) {
        qc.setQueryData<ServiceWithRefs>(['service', id], {
          ...prev, date, start_time, location_id, category_id, worship_leader_id, location, category, leader,
        })
      }
      return { prev }
    },
    onError: (_err, { id }, ctx) => {
      if (ctx?.prev) qc.setQueryData(['service', id], ctx.prev)
    },
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: ['service', id] })
      qc.invalidateQueries({ queryKey: qk.servicesAll() })
    },
  })
}

export function useDeleteService() {
  const qc = useQueryClient()
  return useMutation({
    meta: { failed: 'Nie usunięto nabożeństwa' },
    mutationFn: async (id: string) => {
      const { error } = await db.from('services').delete().eq('id', id)
      if (error) throw error
    },
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: qk.servicesAll() })
      const before = qc.getQueriesData<ServiceWithRefs[]>({ queryKey: qk.servicesAll() })
      qc.setQueriesData<ServiceWithRefs[]>({ queryKey: qk.servicesAll() }, old => old?.filter(s => s.id !== id))
      return { before }
    },
    onError: (_err, _id, ctx) => ctx?.before.forEach(([key, data]) => qc.setQueryData(key, data)),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: qk.servicesAll() })
      invalidateServiceSongQueries(qc)   // jego pieśni znikają też z historii i statystyk
    },
  })
}

export const serviceSongsQuery = (serviceId: string | null) => queryOptions({
  queryKey: qk.serviceSongs(serviceId ?? ''),
  enabled: !!serviceId,
  queryFn: async () => {
    const { data, error } = await db
      .from('service_songs')
      .select('id, service_id, song_id, status, song_order, added_at, song:songs(id, collection_id, number, title, author, original_key, minor, collection:collections(id, name, short_name))')
      .eq('service_id', serviceId!)
      .order('song_order', { nullsFirst: false })
    if (error) throw error
    return data as unknown as ServiceSongWithSong[]
  },
  staleTime: 0,
})
export const useServiceSongs = (serviceId: string | null) => useQuery(serviceSongsQuery(serviceId))

// Liczniki pieśni (zaśpiewane/zaplanowane) dla zestawu nabożeństw — na kafelki
// strony głównej. staleTime 0 + inwalidacja w mutacjach service_songs zapewniają,
// że po dodaniu pieśni z dowolnego miejsca liczby są aktualne po powrocie.
export function useServiceSongCounts(serviceIds: string[]) {
  return useQuery({
    queryKey: qk.serviceSongCounts(serviceIds),
    enabled: serviceIds.length > 0,
    queryFn: async () => {
      const { data, error } = await db
        .from('service_songs')
        .select('service_id, status')
        .in('service_id', serviceIds)
      if (error) throw error
      const counts: Record<string, { sung: number; planned: number }> = {}
      for (const id of serviceIds) counts[id] = { sung: 0, planned: 0 }
      for (const r of data as { service_id: string; status: 'planned' | 'sung' }[]) {
        const c = counts[r.service_id]
        if (!c) continue
        if (r.status === 'sung') c.sung++
        else c.planned++
      }
      return counts
    },
    staleTime: 0,
  })
}

// Zbiory song_id zaśpiewanych/zaplanowanych w DZISIEJSZYCH nabożeństwach (wg globalnego
// filtra lokalizacji) — do wizualnego oznaczania na liście i w overlayu. Gdy brak
// nabożeństwa dziś → puste zbiory (żadnego oznaczenia). Zwracamy oba statusy, żeby
// dołożenie oznaczenia dla ZAPLANOWANYCH było później trywialne (na razie używamy tylko sung).
export function useTodayServiceSongIds() {
  const [locationId] = useLocationFilter()
  const { data: services = [] } = useServices(locationId)
  const today = todayStr()
  const todayIds = services.filter(s => s.date === today).map(s => s.id)
  const query = useQuery({
    queryKey: ['today-service-songs', [...todayIds].sort()],
    enabled: todayIds.length > 0,
    queryFn: async () => {
      const { data, error } = await db
        .from('service_songs')
        .select('song_id, status')
        .in('service_id', todayIds)
      if (error) throw error
      return data as { song_id: string; status: 'planned' | 'sung' }[]
    },
    staleTime: 0,
  })
  // Zbiory powstają dopiero tutaj, bo kopia w telefonie to JSON, a on zbiorów nie zna.
  return useMemo(() => {
    const withStatus = (status: string) => new Set(query.data?.filter(r => r.status === status).map(r => r.song_id))
    return { sung: withStatus('sung'), planned: withStatus('planned') }
  }, [query.data])
}

export function useCreateService() {
  const qc = useQueryClient()
  return useMutation({
    meta: { failed: 'Nie utworzono nabożeństwa' },
    mutationFn: async (input: CreateServiceInput) => {
      const { data, error } = await db.from('services').insert(input).select('id').single()
      if (error) throw error
      return data.id as string
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.servicesAll() }),
  })
}

export function useAddServiceSong() {
  const qc = useQueryClient()
  return useMutation({
    ...serviceSongWrite,
    meta: { failed: 'Nie dodano pieśni', retry: true },
    mutationFn: insertServiceSong,
    onMutate: async (input: AddServiceSongInput) => {
      await changeServiceSongs(qc, input.service_id, rows => [...rows, ...newRow(qc, input)])
    },
    onError: (_err, { service_id, id }) => undoServiceSongs(qc, service_id, rows => rows.filter(r => r.id !== id)),
    onSettled: () => refreshAfterLastWrite(qc),
  })
}

// Jedna reguła w całej aplikacji: dodanie pieśni do ZAŚPIEWANYCH konsumuje jej wpis
// zaplanowany w tym nabożeństwie (awans planned→sung) zamiast wstawiać drugi wiersz.
// Bez tego pieśń figurowała jednocześnie w „Zaplanowane" i „Zaśpiewane", licznik
// zaplanowanych był zawyżony, a „Zaplanuj" zostawało zablokowane na zawsze.
// `planned_id` przekazujemy JAWNIE — hook nie zgaduje stanu z cache'a.
export function useMarkSongSung() {
  const qc = useQueryClient()
  return useMutation({
    ...serviceSongWrite,
    meta: { failed: 'Nie zapisano zaśpiewanej pieśni', retry: true },
    mutationFn: async ({ id, service_id, song_id, planned_id, song_order }: MarkSongSungInput) => {
      if (!planned_id) return insertServiceSong({ id, service_id, song_id, status: 'sung', song_order })
      const { error } = await db.from('service_songs').update({ status: 'sung', song_order }).eq('id', planned_id)
      if (error) throw error
    },
    onMutate: async ({ id, service_id, song_id, planned_id, song_order }) => {
      const before = await changeServiceSongs(qc, service_id, rows => planned_id
        ? rows.map(r => r.id === planned_id ? { ...r, status: 'sung' as const, song_order } : r)
        : [...rows, ...newRow(qc, { id, service_id, song_id, status: 'sung', song_order })])
      return { planned: before.find(r => r.id === planned_id) }
    },
    onError: (_err, { id, service_id, planned_id }, ctx) => undoServiceSongs(qc, service_id, rows => planned_id
      ? rows.map(r => r.id === planned_id ? ctx?.planned ?? r : r)
      : rows.filter(r => r.id !== id)),
    onSettled: () => refreshAfterLastWrite(qc),
  })
}

/** Nowa kolejność po przeciągnięciu: jedna zmiana, nawet gdy przesunęło się kilka pieśni. */
export function useReorderServiceSongs() {
  const qc = useQueryClient()
  const apply = (order: Map<string, number | null>) => (rows: ServiceSongWithSong[]) =>
    rows.map(r => order.has(r.id) ? { ...r, song_order: order.get(r.id)! } : r)
  return useMutation({
    ...serviceSongWrite,
    meta: { failed: 'Nie zapisano kolejności', retry: true },
    mutationFn: async ({ order }: { service_id: string; order: { id: string; song_order: number }[] }) => {
      const answers = await Promise.all(order.map(o =>
        db.from('service_songs').update({ song_order: o.song_order }).eq('id', o.id)))
      const failed = answers.find(a => a.error)
      if (failed?.error) throw failed.error
    },
    onMutate: async ({ service_id, order }) => {
      const before = await changeServiceSongs(qc, service_id, apply(new Map(order.map(o => [o.id, o.song_order]))))
      return { before: new Map(before.map(r => [r.id, r.song_order])) }
    },
    onError: (_err, { service_id, order }, ctx) => undoServiceSongs(qc, service_id,
      apply(new Map(order.map(o => [o.id, ctx?.before.get(o.id) ?? null])))),
    onSettled: () => refreshAfterLastWrite(qc),
  })
}

export function useRemoveServiceSong() {
  const qc = useQueryClient()
  return useMutation({
    ...serviceSongWrite,
    meta: { failed: 'Nie usunięto pieśni z listy', retry: true },
    mutationFn: async ({ id }: { id: string; service_id: string }) => {
      const { error } = await db.from('service_songs').delete().eq('id', id)
      if (error) throw error
    },
    onMutate: async ({ id, service_id }) => {
      const before = await changeServiceSongs(qc, service_id, rows => rows.filter(r => r.id !== id))
      return { removed: before.filter(r => r.id === id) }
    },
    onError: (_err, { service_id }, ctx) => undoServiceSongs(qc, service_id, rows => [...rows, ...(ctx?.removed ?? [])]),
    onSettled: () => refreshAfterLastWrite(qc),
  })
}

/** Cofnięcie: przywraca wiersz dokładnie takim, jaki był, czy został usunięty, czy oznaczony jako zaśpiewany. */
export function useRestoreServiceSong() {
  const qc = useQueryClient()
  return useMutation({
    ...serviceSongWrite,
    meta: { failed: 'Nie cofnięto zmiany', retry: true },
    mutationFn: async ({ id, service_id, song_id, status, song_order, added_at }: ServiceSongWithSong) => {
      const { error } = await db.from('service_songs').upsert({ id, service_id, song_id, status, song_order, added_at })
      if (error) throw error
    },
    onMutate: async (row) => {
      const before = await changeServiceSongs(qc, row.service_id, rows => [...rows.filter(r => r.id !== row.id), row])
      return { before: before.filter(r => r.id === row.id) }
    },
    onError: (_err, row, ctx) => undoServiceSongs(qc, row.service_id, rows => [...rows.filter(r => r.id !== row.id), ...(ctx?.before ?? [])]),
    onSettled: () => refreshAfterLastWrite(qc),
  })
}

/** Klucz mutacji notatek — po nim `SyncIndicator` rozpoznaje, że o tym błędzie
 *  informuje już samo pole notatek, i nie dubluje komunikatu na górze ekranu. */
export const NOTES_MUTATION_KEY = ['service-notes'] as const

export function useUpdateServiceNotes() {
  const qc = useQueryClient()
  return useMutation({
    mutationKey: NOTES_MUTATION_KEY,
    // Notatki pisze się na scenie, przy kiepskim zasięgu. Dwie ciche próby
    // z narastającym odstępem załatwiają większość chwilowych zerwań, zanim
    // użytkownik w ogóle zobaczy czerwień.
    retry: 2,
    retryDelay: attempt => (attempt === 0 ? 1000 : 4000),
    // `networkMode: 'always'` zamiast domyślnego `'online'`. Domyślnie TanStack
    // po nieudanej próbie WSTRZYMUJE mutację: zostaje w stanie `pending`
    // (wskaźnik świeci „zapisywanie" bez końca), a po powrocie sieci sam ją
    // odtwarza — stąd „Nie zapisano" wyskakujące długo po utracie zasięgu,
    // czasem na kilku zaległych próbach naraz. Notatka ma zawieść od razu
    // i widocznie; ponawianiem sterują szkic w localStorage, dotknięcie pola,
    // powrót aplikacji na wierzch i zdarzenie `online`.
    networkMode: 'always',
    mutationFn: async ({ id, notes }: { id: string; notes: string }) => {
      const { error } = await db.from('services').update({ notes }).eq('id', id)
      if (error) throw error
    },
    onMutate: async ({ id, notes }) => {
      await qc.cancelQueries({ queryKey: ['service', id] })
      const prev = qc.getQueryData<ServiceWithRefs>(['service', id])
      qc.setQueryData<ServiceWithRefs>(['service', id], old => old ? { ...old, notes } : old)
      return { prev }
    },
    onError: (_err, { id }, ctx) => {
      if (ctx?.prev) qc.setQueryData(['service', id], ctx.prev)
    },
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: ['service', id] })
      qc.invalidateQueries({ queryKey: qk.servicesAll() })
    },
  })
}

/**
 * Najczęściej śpiewane pieśni — widget na pulpicie.
 *
 * Liczy funkcja SQL `get_top_sung` (patrz `db/migrations/001_app.sql`): pulpit jest
 * ekranem startowym, więc nie chcemy ściągać tu całego śpiewnika po to, żeby
 * pokazać pięć wierszy. Z parametrów funkcji używamy już tylko lokalizacji —
 * pozostałe filtry statystyk zniknęły razem z ich ustawieniami.
 */
export function useTopSung(locationId?: string, limit = 5) {
  return useQuery({
    queryKey: [...qk.topSung(locationId), limit],
    queryFn: async () => {
      const { data, error } = await db.rpc('get_top_sung', {
        p_location_id: locationId ?? null,
        p_leader_id: null,
        p_months: null,
        p_tag_ids_include: [],
        p_tag_ids_exclude: [],
        p_limit: limit,
      })
      if (error) throw error
      return data as TopSungRow[]
    },
    staleTime: 1000 * 60 * 5,
  })
}
