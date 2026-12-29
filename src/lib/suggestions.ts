import { compareServices, timeKey } from './dates.ts'

// Propozycje z kalendarza zboru a zapisane nabożeństwa. Czyste funkcje.

interface Slot { date: string; start_time: string; location_id: string }
interface FromCalendar extends Slot { key: string }
interface Saved extends Slot { id: string; calendar_key: string | null; calendar_start: string | null }

/** Tyle może się różnić godzina, żeby to było nadal to samo spotkanie. Tak samo liczy serwer. */
const SAME_MEETING_MINUTES = 60
const DASHBOARD_DAYS = 7
/** Okno, w którym spotkanie „właśnie się zaczyna": godzina przed i dwie po. */
const STARTING_FROM = -60, STARTING_TO = 120

const minutesOf = (time: string) => Number(time.split(':')[0]) * 60 + Number(time.split(':')[1])
const apart = (a: Slot, b: Slot) => Math.abs(minutesOf(a.start_time) - minutesOf(b.start_time))
const isSameMeeting = (a: Slot, b: Slot) =>
  a.location_id === b.location_id && a.date === b.date && apart(a, b) <= SAME_MEETING_MINUTES

/** Termin wydarzenia w kształcie kolumny `calendar_start`. */
export const calendarStart = (s: Pick<Slot, 'date' | 'start_time'>) => `${s.date}T${timeKey(s.start_time)}:00`

/**
 * Propozycje, których nikt jeszcze nie ma. Nabożeństwo zajmuje wydarzenie, z którego powstało,
 * a dodane ręcznie najbliższe w tym samym miejscu i dniu: dzięki temu nic nie widać podwójnie.
 */
export function openSuggestions<T extends FromCalendar>(
  suggestions: T[], services: Saved[], { today, locationId }: { today: string; locationId?: string },
): T[] {
  const taken = new Set(services.map(s => s.calendar_key))
  const known = new Set(suggestions.map(s => s.key))
  for (const service of services) {
    if (service.calendar_key && known.has(service.calendar_key)) continue
    const nearest = suggestions.filter(s => !taken.has(s.key) && isSameMeeting(s, service))
      .sort((a, b) => apart(a, service) - apart(b, service))[0]
    if (nearest) taken.add(nearest.key)
  }
  return suggestions
    .filter(s => !taken.has(s.key) && s.date >= today && (!locationId || s.location_id === locationId))
    .sort(compareServices)
}

/** Wydarzenie, z którym połączyć nowe nabożeństwo: wybrana propozycja albo pasująca do wpisanych pól. */
export function eventFor<T extends FromCalendar>(fields: Slot, open: T[], picked?: T): T | undefined {
  if (picked && picked.date === fields.date && picked.location_id === fields.location_id) return picked
  return open.filter(s => isSameMeeting(s, fields)).sort((a, b) => apart(a, fields) - apart(b, fields))[0]
}

/** Nowy termin w kalendarzu, jeśli zbór przesunął spotkanie po tym, jak powstało nabożeństwo. */
export function movedTo<T extends FromCalendar>(service: Saved, suggestions: T[]): T | undefined {
  const event = suggestions.find(s => s.key === service.calendar_key)
  if (!event) return undefined
  const now = calendarStart(event)
  return now === service.calendar_start || now === calendarStart(service) ? undefined : event
}

/** Ile minut zostało do początku (ujemne = już trwa) albo `null`, gdy to nie ta pora. */
export function minutesToStart(slot: Pick<Slot, 'date' | 'start_time'>, now: { date: string; time: string }): number | null {
  if (slot.date !== now.date) return null
  const left = minutesOf(slot.start_time) - minutesOf(now.time)
  return left <= -STARTING_FROM && left >= -STARTING_TO ? left : null
}

export type Upcoming<S, T> = { kind: 'service'; service: S } | { kind: 'suggestion'; suggestion: T; startsIn: number | null }

/**
 * Karty na pulpicie: zapisane nabożeństwa i propozycje na najbliższy tydzień według terminu. Propozycja,
 * która właśnie się zaczyna, jest pierwsza, chyba że o tej porze trwa już zapisane nabożeństwo.
 */
export function upcomingCards<S extends Slot & { id: string }, T extends FromCalendar>(
  services: S[], open: T[], now: { date: string; time: string },
): Upcoming<S, T>[] {
  const saved = services.filter(s => s.date >= now.date)
  const lastDay = new Date(Date.parse(`${now.date}T12:00:00Z`) + DASHBOARD_DAYS * 86_400_000).toISOString().slice(0, 10)
  const soon = open.filter(s => s.date <= lastDay)
  // Przy pustym tygodniu jedna dalsza propozycja jest lepsza niż „Brak nadchodzących nabożeństw".
  const offered = soon.length === 0 && saved.length === 0 ? open.slice(0, 1) : soon
  const cards = [
    ...saved.map(service => ({ slot: service as Slot, card: { kind: 'service', service } as Upcoming<S, T> })),
    ...offered.map(suggestion => ({
      slot: suggestion as Slot, card: { kind: 'suggestion', suggestion, startsIn: minutesToStart(suggestion, now) } as Upcoming<S, T>,
    })),
  ].sort((a, b) => compareServices(a.slot, b.slot)).map(c => c.card)

  if (saved.some(s => minutesToStart(s, now) !== null)) return cards
  const starting = cards.findIndex(c => c.kind === 'suggestion' && c.startsIn !== null)
  return starting > 0 ? [cards[starting], ...cards.slice(0, starting), ...cards.slice(starting + 1)] : cards
}
