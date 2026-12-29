// Obozy, konferencje i odwiedziny: kilkudniowe wpisy z kalendarza zboru. Nabożeństwa trafiają
// do nich same, po miejscu i dacie, więc nikt niczego nie przypisuje. Czyste funkcje.
import { plain } from './suggestions.ts'

/** Kilkudniowy wpis z kalendarza. `places` to miejsca kalendarzy, w których stoi. */
export interface CalendarEntry { key: string; title: string; places: string[]; from: string; to: string }
export interface ChurchEvent { key: string; name: string; places: string[]; from: string; to: string }

/** Najdłuższa konferencja ma 9 dni; dłuższe wpisy to ferie i urlopy. */
const LONGEST_DAYS = 10
const NOT_EVENTS = /wynajem|rezerwac|ferie|urlop|zapis|termin|przygotowan|\blan\b/

const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1

/** „w Ustroniu", „na Majorkę": nazwa miejsca bez końcówki, bo w tytule jest odmieniona. */
const inPlace = (place: string) => `(?:we?|na) ${plain(place).replace(/[aeiouy]$/, '').replace(/[^a-z ]/g, '.')}[a-z]{0,3}`
/** „w Tarnopolu": miejsce, którego nie ma na liście lokalizacji. */
const SOMEWHERE_ELSE = /(?:^|\s)(?:we?|na)\s+\p{Lu}\p{Ll}/u

/**
 * Wydarzenia, pod którymi zbierać nabożeństwa. Miejsce mówi najpierw tytuł, potem kalendarz. Wyjazd
 * w miejsce spoza listy (np. miasto na Ukrainie) nie obejmuje nabożeństw u siebie, tylko te
 * w lokalizacjach, które nie mają własnego kalendarza.
 */
export function churchEvents(entries: CalendarEntry[], locations: string[], withCalendar: ReadonlySet<string>): ChurchEvent[] {
  return entries.flatMap(e => {
    const length = days(e.from, e.to)
    if (length < 2 || length > LONGEST_DAYS || NOT_EVENTS.test(plain(e.title))) return []
    const named = locations.find(l => new RegExp(`(?:^|\\s)${inPlace(l)}(?![a-z])`).test(plain(e.title)))
    const places = named ? [named]
      : SOMEWHERE_ELSE.test(e.title) ? locations.filter(l => !withCalendar.has(l))
      : e.places.filter(p => locations.includes(p))
    if (places.length === 0) return []
    return [{ key: e.key, name: named ? withoutPlace(e.title, named) : e.title, places, from: e.from, to: e.to }]
  })
}

/** „BCC Konferencja dla braci w Brunstad" → „BCC Konferencja dla braci": miejsce i tak stoi obok. */
function withoutPlace(title: string, place: string): string {
  const end = plain(title).match(new RegExp(`\\s+${inPlace(place)}$`))
  return end ? title.slice(0, end.index).trim() || title : title
}

const tellingWords = (text: string) => new Set(plain(text).match(/[a-z]{3,}/g)?.filter(w => w.length > 3 || w === 'buk' || w === 'bcc'))

/** „Nabożeństwo młodzieżowe - Obóz noworoczny BUK" → „Nabożeństwo młodzieżowe", gdy obóz i tak widać obok. */
export function withoutEventName(title: string, slot: { date: string; place: string }, events: ChurchEvent[]): string {
  const cut = title.lastIndexOf(' - ')
  if (cut <= 0) return title
  const words = tellingWords(title.slice(cut))
  const isNamed = events.some(e => e.places.includes(slot.place) && e.from <= slot.date && slot.date <= e.to
    && [...tellingWords(e.name)].some(w => words.has(w)))
  return isNamed ? title.slice(0, cut).trim() : title
}
