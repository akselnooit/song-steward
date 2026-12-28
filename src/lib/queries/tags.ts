import { useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { db } from '../db'
import { qk } from './keys'
import { quietRetry } from './writes'
import type { SongForSearch } from './songs'
import type { SongDetail, SongTag, Tag } from '../types'

interface PendingTagEntry extends SongTag {
  song: { id: string; number: number; title: string; collection: { short_name: string } }
  tag: { id: string; name: string }
}

export function usePendingTags() {
  return useQuery({
    queryKey: qk.pendingTags(),
    queryFn: async () => {
      const { data, error } = await db
        .from('song_tags')
        .select('song_id, tag_id, source, pending_removal, song:songs(id, number, title, collection:collections(short_name)), tag:tags(id, name)')
        .or('source.eq.user,pending_removal.eq.true')
        .is('proposal_id', null)   // zmiany proponowane przez AI mają własny ekran
        .order('song_id')
      if (error) throw error
      return data as unknown as PendingTagEntry[]
    },
    staleTime: 0,
  })
}

// ── Zmiana tagu przy pieśni ──────────────────────────────────────

type Target = Pick<SongTag, 'song_id' | 'tag_id'>
/** `null` = pieśń nie ma tego tagu. */
type TagState = Pick<SongTag, 'source' | 'pending_removal'> | null

const waits = (state: TagState) => !!state && (state.source === 'user' || state.pending_removal)

/** Tag pieśni widać w jej podglądzie, w filtrach i w moderacji. Zmieniamy wszystkie trzy miejsca naraz. */
function showTag(qc: QueryClient, { song_id, tag_id }: Target, state: TagState) {
  qc.setQueryData<SongDetail>(qk.songDetail(song_id), song => {
    if (!song) return song
    if (!state) return { ...song, song_tags: song.song_tags.filter(t => t.tag_id !== tag_id) }
    if (song.song_tags.some(t => t.tag_id === tag_id)) {
      return { ...song, song_tags: song.song_tags.map(t => t.tag_id === tag_id ? { ...t, ...state } : t) }
    }
    const tag = qc.getQueryData<Tag[]>(qk.tags())?.find(t => t.id === tag_id)
    return tag ? { ...song, song_tags: [...song.song_tags, { song_id, tag_id, ...state, tag }] } : song
  })
  qc.setQueryData<SongForSearch[]>(qk.songsForSearch(), songs => songs?.map(s => {
    if (s.id !== song_id) return s
    const others = s.tagIds.filter(id => id !== tag_id)
    return { ...s, tagIds: state && !state.pending_removal ? [...others, tag_id] : others }
  }))
  if (!waits(state)) {
    qc.setQueryData<PendingTagEntry[]>(qk.pendingTags(), old => old?.filter(e => e.song_id !== song_id || e.tag_id !== tag_id))
  }
}

const TAG_WRITES = ['song-tags-write'] as const

/**
 * `next` mówi, jaki tag ma być po zmianie, na podstawie tego, jaki jest teraz.
 * `inOrder`: zapisy z edytora idą po kolei, bo ten sam tag bywa klikany dwa razy.
 */
function useTagWrite<T extends Target>(options: {
  failed: string
  inOrder?: boolean
  write: (input: T) => PromiseLike<{ error: { code?: string } | null }>
  next: (now: NonNullable<TagState>, input: T) => TagState
}) {
  const qc = useQueryClient()
  return useMutation({
    mutationKey: TAG_WRITES,
    ...(options.inOrder && { scope: { id: 'song-tags' } }),
    ...quietRetry,
    meta: { failed: options.failed, retry: true },
    mutationFn: async (input: T) => {
      const { error } = await options.write(input)
      if (error && error.code !== '23505') throw error   // ten tag już tam jest, więc cel osiągnięty
    },
    onMutate: async (input) => {
      await Promise.all([
        qc.cancelQueries({ queryKey: qk.songDetail(input.song_id) }),
        qc.cancelQueries({ queryKey: qk.pendingTags() }),
      ])
      const queue = qc.getQueryData<PendingTagEntry[]>(qk.pendingTags())
      const same = (t: { tag_id: string }) => t.tag_id === input.tag_id
      const entry = queue?.find(e => e.song_id === input.song_id && same(e))
      const row = qc.getQueryData<SongDetail>(qk.songDetail(input.song_id))?.song_tags.find(same) ?? entry
      const now: TagState = row ? { source: row.source, pending_removal: row.pending_removal } : null
      showTag(qc, input, options.next(now ?? { source: 'confirmed', pending_removal: false }, input))
      return { now, entry }
    },
    onError: (_err, input, ctx) => {
      if (!ctx) return
      showTag(qc, input, ctx.now)
      if (ctx.entry) qc.setQueryData<PendingTagEntry[]>(qk.pendingTags(), old => old && [...old, ctx.entry!])
    },
    onSettled: () => {
      // Przy „Zatwierdź wszystko" odświeżamy raz, po ostatnim zapisie.
      if (qc.isMutating({ mutationKey: TAG_WRITES }) !== 1) return
      qc.invalidateQueries({ queryKey: ['song'] })
      qc.invalidateQueries({ queryKey: qk.pendingTags() })
    },
  })
}

const rows = () => db.from('song_tags')
const removeRow = ({ song_id, tag_id }: Target) => rows().delete().eq('song_id', song_id).eq('tag_id', tag_id)
const updateRow = ({ song_id, tag_id }: Target, patch: Partial<SongTag>) =>
  rows().update(patch).eq('song_id', song_id).eq('tag_id', tag_id)

export const useAddSongTag = () => useTagWrite({
  failed: 'Nie dodano tagu',
  inOrder: true,
  write: ({ song_id, tag_id }) => rows().insert({ song_id, tag_id, source: 'user', pending_removal: false }),
  next: () => ({ source: 'user', pending_removal: false }),
})

/** Własny, jeszcze niezatwierdzony tag znika od razu; każdy inny czeka na moderację. */
export const useRemoveSongTag = () => useTagWrite<Target & { source: string }>({
  failed: 'Nie usunięto tagu',
  inOrder: true,
  write: input => input.source === 'user' ? removeRow(input) : updateRow(input, { pending_removal: true }),
  next: (now, { source }) => source === 'user' ? null : { ...now, pending_removal: true },
})

export const useRestoreTag = () => useTagWrite({
  failed: 'Nie przywrócono tagu',
  inOrder: true,
  write: input => updateRow(input, { pending_removal: false }),
  next: now => ({ ...now, pending_removal: false }),
})

export const useConfirmTagAddition = () => useTagWrite({
  failed: 'Nie zatwierdzono tagu',
  write: input => updateRow(input, { source: 'confirmed' }),
  next: now => ({ ...now, source: 'confirmed' }),
})

export const useRejectTagAddition = () => useTagWrite({
  failed: 'Nie odrzucono tagu',
  write: input => removeRow(input).eq('source', 'user'),
  next: () => null,
})

export const useConfirmTagRemoval = () => useTagWrite({
  failed: 'Nie zatwierdzono usunięcia',
  write: removeRow,
  next: () => null,
})
