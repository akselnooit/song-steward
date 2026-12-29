import { useMemo } from 'react'
import { queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { db } from '../db'
import { compareServices } from '../dates'
import { songStats } from '../songList'
import { tagsQuery } from './dictionaries'
import { qk } from './keys'
import { useServices, useSungServiceSongs } from './services'
import { quietRetry } from './writes'
import type { SongLine } from '../search'
import type { SongWithCollection, SongDetail } from '../types'

export interface SongForSearch extends SongWithCollection {
  tagIds: string[]
  lines: SongLine[]
  /** `false`: bez refrenu albo refren zaczyna się jak tytuł, więc nie ma czego dopisywać. */
  needs_chorus: boolean
}

/**
 * Statystyki śpiewania per pieśń, zawężone globalnym filtrem lokalizacji.
 *
 * Liczone na kliencie ze zbioru zaśpiewanych wpisów i pełnej listy nabożeństw
 * (obie i tak są w cache'u) — patrz komentarz przy `useSungServiceSongs`.
 * Nabożeństwa pobieramy BEZ filtra lokalizacji, żeby przełączenie filtra
 * nie wymuszało nowego zapytania; zawężamy tutaj.
 */
export function useSongStats(locationId?: string) {
  const { data: services } = useServices()
  const { data: sungRows } = useSungServiceSongs()

  return useMemo(() => songStats(services ?? [], sungRows ?? [], locationId), [services, sungRows, locationId])
}

async function fetchAllSongTags() {
  const PAGE = 1000
  let from = 0
  const rows: { song_id: string; tag_id: string }[] = []
  while (true) {
    const { data, error } = await db
      .from('song_tags')
      .select('song_id, tag_id')
      .eq('pending_removal', false)
      .range(from, from + PAGE - 1)
    if (error) throw error
    rows.push(...data)
    if (data.length < PAGE) break
    from += PAGE
  }
  return rows
}

export const songsForSearchQuery = queryOptions({
  queryKey: qk.songsForSearch(),
  queryFn: async () => {
    const [songsRes, tagRows] = await Promise.all([
      db
        .from('songs')
        .select('id, collection_id, number, title, author, author_image, original_key, minor, needs_chorus, collection:collections(id, name, short_name), lines:song_lines(part, language, text)')
        .order('number'),
      fetchAllSongTags(),
    ])
    if (songsRes.error) throw songsRes.error

    const tagMap = new Map<string, string[]>()
    for (const { song_id, tag_id } of tagRows) {
      const arr = tagMap.get(song_id) ?? []
      arr.push(tag_id)
      tagMap.set(song_id, arr)
    }

    return (songsRes.data as unknown as Omit<SongForSearch, 'tagIds'>[]).map(s => ({
      ...s,
      tagIds: tagMap.get(s.id) ?? [],
    })) as SongForSearch[]
  },
  staleTime: 1000 * 60 * 5,
})
export const useAllSongsForSearch = () => useQuery(songsForSearchQuery)

/** Zmiana jednej pieśni na liście w telefonie, zanim odpowie serwer. */
const patchSong = (qc: QueryClient, songId: string, patch: Partial<SongForSearch>) =>
  qc.setQueryData(songsForSearchQuery.queryKey, songs => songs?.map(s => s.id === songId ? { ...s, ...patch } : s))

/** Cały śpiewnik to największe zapytanie, więc nie pobieramy go po każdym zapisie, tylko przy następnym wejściu na listę. */
const refreshLater = (qc: QueryClient) =>
  qc.invalidateQueries({ queryKey: songsForSearchQuery.queryKey, refetchType: 'none' })

/** Zmienione wersy do szukania przy jednej pieśni. Pusty tekst usuwa wers. */
export function useSaveSongLines() {
  const qc = useQueryClient()

  return useMutation({
    scope: { id: 'song-lines' },
    ...quietRetry,
    meta: { failed: 'Nie zapisano wersów', retry: true },
    mutationFn: async ({ song_id, lines }: { song_id: string; lines: SongLine[] }) => {
      const kept = lines.filter(l => l.text)
      if (kept.length > 0) {
        const { error } = await db.from('song_lines').upsert(kept.map(l => ({ song_id, ...l })))
        if (error) throw error
      }
      for (const { part, language } of lines.filter(l => !l.text)) {
        const { error } = await db.from('song_lines').delete().match({ song_id, part, language })
        if (error) throw error
      }
    },
    onMutate: async ({ song_id, lines }) => {
      await qc.cancelQueries({ queryKey: songsForSearchQuery.queryKey })
      const before = qc.getQueryData(songsForSearchQuery.queryKey)?.find(s => s.id === song_id)?.lines ?? []
      const untouched = before.filter(old => !lines.some(l => l.part === old.part && l.language === old.language))
      patchSong(qc, song_id, { lines: [...untouched, ...lines.filter(l => l.text)] })
      return { before }
    },
    onError: (_err, { song_id }, ctx) => { if (ctx) patchSong(qc, song_id, { lines: ctx.before }) },
    onSettled: () => refreshLater(qc),
  })
}

/** Czy pieśń ma być na liście refrenów do dopisania. */
export function useSetNeedsChorus() {
  const qc = useQueryClient()
  return useMutation({
    scope: { id: 'song-lines' },
    ...quietRetry,
    meta: { failed: 'Nie zapisano zmiany przy refrenie', retry: true },
    mutationFn: async ({ song_id, needs_chorus }: { song_id: string; needs_chorus: boolean }) => {
      const { error } = await db.from('songs').update({ needs_chorus }).eq('id', song_id)
      if (error) throw error
    },
    onMutate: async ({ song_id, needs_chorus }) => {
      await qc.cancelQueries({ queryKey: songsForSearchQuery.queryKey })
      patchSong(qc, song_id, { needs_chorus })
    },
    onError: (_err, { song_id, needs_chorus }) => patchSong(qc, song_id, { needs_chorus: !needs_chorus }),
    onSettled: () => refreshLater(qc),
  })
}

/** Pieśń złożona z tego, co już jest w telefonie. Nie wiadomo z tego, kto dodał tag, więc tagi nie mają koloru źródła. */
function songFromList(qc: QueryClient, songId: string): SongDetail | undefined {
  const song = qc.getQueryData(songsForSearchQuery.queryKey)?.find(s => s.id === songId)
  if (!song) return undefined
  const tags = new Map(qc.getQueryData(tagsQuery.queryKey)?.map(t => [t.id, t]))
  return {
    ...song,
    song_tags: song.tagIds.flatMap(id => tags.get(id) ?? []).map(tag =>
      ({ song_id: songId, tag_id: tag.id, source: 'confirmed', pending_removal: false, tag })),
  }
}

/**
 * Pełna pieśń z serwera, a do tego czasu (albo bez zasięgu) jej wersja z listy,
 * dzięki czemu podgląd otwiera się od razu. `complete` mówi, która to z nich.
 */
export function useSongDetail(songId: string | null) {
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: qk.songDetail(songId ?? ''),
    enabled: !!songId,
    queryFn: async () => {
      const { data, error } = await db
        .from('songs')
        .select(`
          id, collection_id, number, title, author, author_image, original_key, minor,
          collection:collections(id, name, short_name),
          song_tags(tag_id, source, pending_removal, tag:tags(id, name, category_id, description), proposal:tag_proposals(id, action, reason))
        `)
        .eq('id', songId!)
        .single()
      if (error) throw error
      return data as unknown as SongDetail
    },
    staleTime: 1000 * 60 * 5,
  })
  const fromList = useMemo(() => songId && !data ? songFromList(qc, songId) : undefined, [qc, songId, data])
  return { data: data ?? fromList, complete: !!data }
}

export function useSongHistory(songId: string | null, locationId?: string) {
  return useQuery({
    queryKey: ['song-history', songId, locationId],
    enabled: !!songId,
    queryFn: async () => {
      let q = db
        .from('service_songs')
        .select('id, status, added_at, service:services!inner(id, date, start_time, location:locations(name), leader:worship_leaders(name))')
        .eq('song_id', songId!)
        .eq('status', 'sung')
        // `added_at` ogranicza PULĘ do 20 najnowszych wpisów. Nie da się tego zrobić
        // po dacie nabożeństwa: PostgREST nie sortuje wierszy nadrzędnych po kolumnie
        // zagnieżdżonego zasobu (`referencedTable` porządkuje wnętrze zagnieżdżenia),
        // więc kolejność do wyświetlenia ustawiamy niżej, na kliencie.
        .order('added_at', { ascending: false })
        .limit(20)
      if (locationId) q = q.eq('service.location_id', locationId)
      const { data, error } = await q
      if (error) throw error
      // Chronologia NABOŻEŃSTW, nie kolejność odhaczania w apce: przy nadrabianiu
      // zaległości `added_at` stawiał stare nabożeństwo nad nowszym.
      return [...(data ?? [])].sort((a, b) => {
        const x = a.service as unknown as { date: string; start_time: string } | null
        const y = b.service as unknown as { date: string; start_time: string } | null
        if (!x || !y) return 0
        return compareServices(y, x)
      })
    },
    staleTime: 1000 * 60 * 5,
  })
}
