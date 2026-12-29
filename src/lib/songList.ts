import type { SongLine } from './search.ts'
import { compareSongs } from './utils.ts'

// Filtry, statystyki i porządek listy pieśni. Czyste funkcje: dostają dane, zwracają wynik.

/** Ile razy pieśń była zaśpiewana i kiedy ostatnio (`null` = nigdy). */
export interface SongStat {
  count: number
  lastDate: string | null
}

/**
 * Porządek listy pieśni.
 * - `number` — numer rosnąco (przeglądanie śpiewnika, domyślny),
 * - `rare`   — nigdy niegrane na początku, potem od najdawniej granych,
 * - `often`  — od najczęściej granych.
 */
export type SortMode = 'number' | 'rare' | 'often'

/** Dołączone tagi muszą być wszystkie (AND), a wykluczonego nie może być żadnego (NOT). */
export function matchesTags(tagIds: string[], include: ReadonlySet<string>, exclude: ReadonlySet<string>): boolean {
  for (const id of include) if (!tagIds.includes(id)) return false
  return !tagIds.some(id => exclude.has(id))
}

/** Statystyki śpiewania każdej pieśni, opcjonalnie tylko z jednej lokalizacji. */
export function songStats(
  services: { id: string; date: string; location_id: string }[],
  sung: { song_id: string; service_id: string }[],
  locationId?: string,
): Map<string, SongStat> {
  const counted = new Map(services.filter(s => !locationId || s.location_id === locationId).map(s => [s.id, s.date]))
  const stats = new Map<string, SongStat>()
  for (const { song_id, service_id } of sung) {
    const date = counted.get(service_id)
    if (!date) continue
    const { count, lastDate } = stats.get(song_id) ?? { count: 0, lastDate: null }
    stats.set(song_id, { count: count + 1, lastDate: lastDate && lastDate > date ? lastDate : date })
  }
  return stats
}

/** Przy remisie statystyk decyduje numer, żeby lista nigdy nie „drgała" losowo. */
export function sortSongs<T extends { id: string; number: number; collection: { short_name: string } }>(
  songs: T[], mode: SortMode, stats: ReadonlyMap<string, SongStat>,
): T[] {
  const byNumber = (a: T, b: T) =>
    compareSongs({ number: a.number, short: a.collection.short_name }, { number: b.number, short: b.collection.short_name })
  const count = (s: T) => stats.get(s.id)?.count ?? 0
  // Nigdy niegrane mają pustą datę, a pusty tekst jest przed każdą datą ISO.
  const last = (s: T) => stats.get(s.id)?.lastDate ?? ''
  return [...songs].sort((a, b) =>
    (mode === 'often' ? count(b) - count(a) : mode === 'rare' ? last(a).localeCompare(last(b)) : 0) || byNumber(a, b))
}

/**
 * Pieśni bez refrenu do szukania, od najczęściej śpiewanych.
 * Odłożone są na końcu, w kolejności odkładania, więc wracają same, gdy reszta jest gotowa.
 */
export function chorusQueue<T extends { id: string; number: number; collection: { short_name: string }; lines: SongLine[]; needs_chorus: boolean }>(
  songs: T[], stats: ReadonlyMap<string, SongStat>, skipped: string[],
): T[] {
  const missing = sortSongs(songs.filter(s => s.needs_chorus && !s.lines.some(l => l.part === 'chorus')), 'often', stats)
  return [
    ...missing.filter(s => !skipped.includes(s.id)),
    ...skipped.flatMap(id => missing.find(s => s.id === id) ?? []),
  ]
}

/** Tagi pieśni od najczęstszego, razem z liczbą pieśni, które go mają. */
export function countTags(songs: { tagIds: string[] }[]): { id: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const s of songs) for (const id of s.tagIds) counts.set(id, (counts.get(id) ?? 0) + 1)
  return [...counts].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count)
}
