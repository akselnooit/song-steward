import { compareServices } from './dates.ts'

// Obozy, konferencje i odwiedziny. Nabożeństwo należy do wydarzenia, gdy zgadza się miejsce i data,
// więc nikt niczego nie przypisuje. Czyste funkcje.

interface Slot { date: string; location_id: string }
interface Event { key: string; starts_on: string; ends_on: string; location_ids: string[] }

const length = (e: Event) => Date.parse(e.ends_on) - Date.parse(e.starts_on)

/** Wydarzenie, w którym mieści się nabożeństwo. Z dwóch naraz krótsze, bo mówi więcej. */
export const eventOf = <E extends Event>(slot: Slot, events: E[]): E | undefined => events
  .filter(e => e.starts_on <= slot.date && slot.date <= e.ends_on && e.location_ids.includes(slot.location_id))
  .sort((a, b) => length(a) - length(b))[0]

/** Tylko wydarzenia, w których jest co zbierać: od dwóch nabożeństw albo propozycji. */
export function gathering<E extends Event>(events: E[], slots: Slot[]): E[] {
  const counts = new Map<string, number>()
  for (const s of slots) {
    const key = eventOf(s, events)?.key
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return events.filter(e => (counts.get(e.key) ?? 0) >= 2)
}

/** Lista z wydarzeniami w jednym kawałku, w miejscu pierwszego nabożeństwa. Kolejność w środku się nie zmienia. */
export function byEvent<T extends Slot, E extends Event>(list: T[], events: E[]): { event: E | null; items: T[] }[] {
  const blocks: { event: E | null; items: T[] }[] = []
  for (const item of list) {
    const event = eventOf(item, events) ?? null
    const open = event && blocks.find(b => b.event?.key === event.key)
    if (open) open.items.push(item)
    else blocks.push({ event, items: [item] })
  }
  return blocks
}

/** Dla każdej pieśni dni, w których śpiewano ją na innych nabożeństwach tego samego wydarzenia. */
export function sungAtEvent<S extends Slot & { id: string; start_time: string }>(
  here: S, event: Event, services: S[], sung: { service_id: string; song_id: string }[],
): Map<string, string[]> {
  const others = new Map(services
    .filter(s => s.id !== here.id && eventOf(s, [event])).sort(compareServices).map(s => [s.id, s.date]))
  const days = new Map<string, string[]>()
  for (const [id, date] of others) {
    for (const { song_id } of sung.filter(r => r.service_id === id)) {
      const known = days.get(song_id) ?? []
      if (!known.includes(date)) days.set(song_id, [...known, date])
    }
  }
  return days
}
