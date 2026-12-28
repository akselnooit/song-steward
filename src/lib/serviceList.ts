import { compareServices } from './dates.ts'

interface Dated { date: string; start_time: string }

/**
 * Lista nabożeństw: najpierw to, co przed nami (od najbliższego, razem z dzisiejszym),
 * potem minione miesiące od najnowszego. Miesiąc to „RRRR-MM".
 */
export function groupServices<T extends Dated>(services: T[], today: string): { upcoming: T[]; months: { month: string; services: T[] }[] } {
  const sorted = [...services].sort(compareServices)
  const months = new Map<string, T[]>()
  for (const s of sorted.filter(s => s.date < today).reverse()) {
    const month = s.date.slice(0, 7)
    months.set(month, [...(months.get(month) ?? []), s])
  }
  return {
    upcoming: sorted.filter(s => s.date >= today),
    months: [...months].map(([month, services]) => ({ month, services })),
  }
}
