import { fold } from './search.ts'

interface Named { title: string | null; category: { name: string } | null }

/** Jak nazywa się nabożeństwo: własna nazwa, a bez niej kategoria. */
export const nameOf = (s: Named): string => s.title ?? s.category?.name ?? 'Nabożeństwo'

/** Kategoria obok nazwy. Pusta, gdy nazwa już ją mówi („Nabożeństwo młodzieżowe" i „Młodzieżowe"). */
export function kindOf(s: Named): string | null {
  if (!s.title || !s.category) return null
  const kind = fold(s.category.name)
  return fold(s.title).includes(kind.slice(0, Math.max(4, kind.length - 3))) ? null : s.category.name
}
