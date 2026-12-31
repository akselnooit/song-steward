import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { db } from '../db'
import { sortLyrics, withoutProposals, withProposalsBack, type SongLyric } from '../proposals'
import { compareSongs } from '../utils'
import { qk } from './keys'
import { quietRetry } from './writes'
import type { SongForSearch } from './songs'

export interface TagProposal {
  id: string
  tag_id: string
  action: 'add' | 'remove'
  reason: string
  tag: { id: string; name: string }
}

export interface ProposalSong {
  id: string
  number: number
  title: string
  author: string | null
  collection: { short_name: string }
  song_tags: { tag_id: string; proposal_id: string | null; tag: { id: string; name: string } }[]
  tag_proposals: TagProposal[]
}

/** Pieśni, przy których AI proponuje zmianę tagów i nikt jeszcze o niej nie zdecydował. */
export function useProposalSongs() {
  return useQuery({
    queryKey: qk.proposalSongs(),
    queryFn: async () => {
      const { data, error } = await db
        .from('songs')
        .select('id, number, title, author, collection:collections(short_name), song_tags(tag_id, proposal_id, tag:tags(id, name)), tag_proposals!inner(id, tag_id, action, reason, tag:tags(id, name))')
        .is('tag_proposals.accepted', null)
      if (error) throw error
      return (data as unknown as ProposalSong[]).sort((a, b) =>
        compareSongs({ number: a.number, short: a.collection.short_name }, { number: b.number, short: b.collection.short_name }))
    },
    staleTime: 1000 * 60,
  })
}

/** Sama liczba czekających zmian, na pulpit i do Ustawień. */
export function useProposalCount(): number {
  const { data = 0 } = useQuery({
    queryKey: qk.proposalCount(),
    queryFn: async () => {
      const { count, error } = await db.from('tag_proposals').select('id', { count: 'exact', head: true }).is('accepted', null)
      if (error) throw error
      return count ?? 0
    },
    staleTime: 1000 * 60,
  })
  return data
}

export interface Decision {
  id: string
  song_id: string
  tag_id: string
  action: 'add' | 'remove'
  accept: boolean
}

/** Propozycje już działają w filtrach, więc coś zmienia tam dopiero odrzucenie albo jego cofnięcie. */
function updateFilters(qc: QueryClient, rejected: Decision[], undo: boolean) {
  const changes = new Map<string, Map<string, boolean>>()
  for (const d of rejected) {
    const song = changes.get(d.song_id) ?? new Map<string, boolean>()
    changes.set(d.song_id, song.set(d.tag_id, (d.action === 'remove') !== undo))
  }
  if (changes.size === 0) return
  qc.setQueryData<SongForSearch[]>(qk.songsForSearch(), songs => songs?.map(s => {
    const own = changes.get(s.id)
    if (!own) return s
    return { ...s, tagIds: [...s.tagIds.filter(id => !own.has(id)), ...[...own].filter(([, has]) => has).map(([id]) => id)] }
  }))
}

const WRITES = ['tag-proposals-write'] as const

function useProposalWrite<T extends { decisions: Decision[]; before?: ProposalSong[] }>(options: {
  failed: string
  write: (input: T) => PromiseLike<{ error: unknown }>
  undo: boolean
}) {
  const qc = useQueryClient()
  const show = (input: T, before: ProposalSong[], undo: boolean) => {
    const ids = new Set(input.decisions.map(d => d.id))
    qc.setQueryData<ProposalSong[]>(qk.proposalSongs(), songs =>
      songs && (undo ? withProposalsBack(songs, before, ids) : withoutProposals(songs, ids)))
    qc.setQueryData<number>(qk.proposalCount(), n => n === undefined ? n : Math.max(0, n + (undo ? ids.size : -ids.size)))
    updateFilters(qc, input.decisions.filter(d => !d.accept), undo)
  }
  return useMutation({
    mutationKey: WRITES,
    scope: { id: 'tag-proposals' },
    ...quietRetry,
    meta: { failed: options.failed, retry: true },
    mutationFn: async (input: T) => {
      const { error } = await options.write(input)
      if (error) throw error
    },
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: qk.proposalSongs() })
      const before = input.before ?? qc.getQueryData<ProposalSong[]>(qk.proposalSongs()) ?? []
      show(input, before, options.undo)
      return { before }
    },
    onError: (_err, input, ctx) => { if (ctx) show(input, ctx.before, !options.undo) },
    onSettled: () => {
      if (qc.isMutating({ mutationKey: WRITES }) !== 1) return
      qc.invalidateQueries({ queryKey: ['song'] })
      qc.invalidateQueries({ queryKey: qk.proposalCount() })
      qc.invalidateQueries({ queryKey: qk.proposalSongs() })
    },
  })
}

/** Jedna decyzja może część propozycji przyjąć, a część odrzucić. Baza zapisuje ją w całości albo wcale. */
export const useDecideProposals = () => useProposalWrite<{ decisions: Decision[] }>({
  failed: 'Nie zapisano decyzji o tagach',
  undo: false,
  write: ({ decisions }) => db.rpc('decide_tag_proposals', {
    p_accept: decisions.filter(d => d.accept).map(d => d.id),
    p_reject: decisions.filter(d => !d.accept).map(d => d.id),
  }),
})

/** „Cofnij" po ostatniej decyzji. `before` to pieśni sprzed niej. */
export const useReopenProposals = () => useProposalWrite<{ decisions: Decision[]; before: ProposalSong[] }>({
  failed: 'Nie cofnięto decyzji',
  undo: true,
  write: ({ decisions }) => db.rpc('reopen_tag_proposals', { p_ids: decisions.map(d => d.id) }),
})

/** Tymczasowy pełny tekst pieśni na czas przeglądu propozycji AI. */
export function useSongLyrics(songId: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.songLyrics(songId),
    enabled,
    queryFn: async () => {
      const { data, error } = await db
        .from('song_lyrics')
        .select('language, body')
        .eq('song_id', songId)
      if (error) throw error
      return sortLyrics((data ?? []) as SongLyric[])
    },
    staleTime: 1000 * 60 * 30,
  })
}
