import { timeKey } from './dates.ts'

// Kolejność pieśni na nabożeństwie i pilnowanie terminów. Czyste funkcje.

interface Row { id: string; status: 'planned' | 'sung'; song_order: number | null }

/** Pieśni o danym statusie od pierwszej. Wpis bez kolejności: zaplanowany na koniec, zaśpiewany na początek. */
export function inOrder<T extends Row>(rows: T[], status: Row['status']): T[] {
  const place = (r: Row) => r.song_order ?? (status === 'planned' ? Infinity : -1)
  // Różnica dwóch nieskończoności to NaN, więc równość sprawdzamy osobno.
  return rows.filter(r => r.status === status).sort((a, b) => place(a) === place(b) ? 0 : place(a) - place(b))
}

/** Miejsce za ostatnią pieśnią. Liczone od najwyższego numeru, bo po usunięciach zostają luki. */
export const nextOrder = (rows: Row[], status: Row['status']) =>
  rows.reduce((max, r) => r.status === status ? Math.max(max, r.song_order ?? -1) : max, -1) + 1

/** Co zapisać, żeby pieśni szły w podanej kolejności. Pomija te, które już są na swoim miejscu. */
export const orderChanges = (rows: Row[]) =>
  rows.map((r, i) => ({ id: r.id, song_order: i })).filter((change, i) => rows[i].song_order !== change.song_order)

/**
 * Nabożeństwo, które już zajmuje ten termin w tej lokalizacji. Taki zapis i tak
 * odrzuciłaby baza, ale lepiej powiedzieć to przed tapnięciem. `ownId` to edytowane
 * nabożeństwo: nie koliduje samo ze sobą.
 */
export function clashingService<T extends { id: string; date: string; start_time: string; location_id: string }>(
  services: T[], slot: { date: string; time: string | null; locationId: string }, ownId?: string,
): T | undefined {
  const { date, time, locationId } = slot
  if (!time) return undefined
  return services.find(s =>
    s.id !== ownId && s.date === date && s.location_id === locationId && timeKey(s.start_time) === timeKey(time))
}

/** Od najczęściej używanych, bo dwie–trzy kategorie to prawie każde nabożeństwo. Przy remisie alfabet. */
export function byUsage<T extends { id: string; name: string }>(categories: T[], services: { category_id: string }[]): T[] {
  const uses = (c: T) => services.filter(s => s.category_id === c.id).length
  return [...categories].sort((a, b) => uses(b) - uses(a) || a.name.localeCompare(b.name, 'pl'))
}
