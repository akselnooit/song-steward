// Jedno miejsce na formatowanie dat i godzin. Wcześniej `todayStr` i
// `formatDatePL` żyły w czterech plikach ekranów — każda kopia z innym
// formatem, więc ta sama data wyglądała inaczej na pulpicie i na liście.

export function todayStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Data z bazy to czysty `DATE` bez strefy. Doklejamy południe, bo o północy
// przesunięcie strefy potrafi cofnąć datę o dzień.
function parse(dateStr: string): Date {
  return new Date(`${dateStr}T12:00:00`)
}

/** „czwartek, 6 sierpnia" — nagłówek karty nabożeństwa na pulpicie. */
export function formatDatePL(dateStr: string): string {
  return parse(dateStr).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' })
}

/** „6 sierpnia 2026" — ekran Live i arkusz pieśni. */
export function formatDateWithYearPL(dateStr: string): string {
  return parse(dateStr).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' })
}

/** „15–23 lipca", „28 grudnia – 1 stycznia" — wydarzenie na kilka dni. Skrót („15–23 lip") na listy. */
export function rangePL(from: string, to: string, month: 'long' | 'short' = 'long'): string {
  const day = (date: string) => parse(date).toLocaleDateString('pl-PL', { day: 'numeric', month })
  return from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8))}–${day(to)}` : `${day(from)} – ${day(to)}`
}

/** „29 grudnia, 20:31" — chwila zapisana na serwerze. */
export function formatMomentPL(iso: string): string {
  return new Date(iso).toLocaleString('pl-PL', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
}

/** „Grudzień 2026" z „2026-12" — nagłówki na liście „Nabożeństwa". */
export function monthPL(month: string): string {
  const name = parse(`${month}-01`).toLocaleDateString('pl-PL', { month: 'long', year: 'numeric' })
  return name[0].toUpperCase() + name.slice(1)
}

/** „niedz.", „czw." — pod numerem dnia na liście „Nabożeństwa". */
export function weekdayPL(dateStr: string): string {
  return parse(dateStr).toLocaleDateString('pl-PL', { weekday: 'short' })
}

/** „sty" — pod numerem dnia, gdy lista obejmuje różne miesiące. */
export function shortMonthPL(dateStr: string): string {
  return parse(dateStr).toLocaleDateString('pl-PL', { month: 'short' })
}

/** „jutro", „za 5 dni" — karta nadchodzącego nabożeństwa. */
export function untilDayPL(dateStr: string): string {
  const n = -daysAgo(dateStr)
  return n <= 0 ? 'dziś' : n === 1 ? 'jutro' : `za ${n} dni`
}

/** „zaczyna się za 40 min", „zaczęło się 10 min temu" — propozycja, której pora właśnie nadeszła. */
export function startsInPL(minutes: number): string {
  if (minutes === 0) return 'zaczyna się teraz'
  const n = Math.abs(minutes)
  const length = n < 60 ? `${n} min` : n % 60 === 0 ? `${n / 60} godz.` : `${Math.floor(n / 60)} godz. ${n % 60} min`
  return minutes > 0 ? `zaczyna się za ${length}` : `zaczęło się ${length} temu`
}

/** Data dzienna: 27.07, a przy innym roku 27.07.25 — żeby stare wpisy nie kłamały. */
export function shortDatePL(dateStr: string): string {
  const [y, m, d] = dateStr.split('-')
  const sameYear = y === String(new Date().getFullYear())
  return sameYear ? `${d}.${m}` : `${d}.${m}.${y.slice(2)}`
}

// Ile pełnych dni temu (po dobach lokalnych, nie po 24 h — inaczej strefa czasu
// i zmiana czasu potrafią przesunąć „wczoraj" o dzień).
function daysAgo(dateStr: string): number {
  const d = parse(dateStr)
  const now = new Date()
  const a = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((b - a) / 86400000)
}

/**
 * Etykieta względna dla kafelka „Ostatnio odbyte". Druga linia kafelka zawsze
 * pokazuje konkretną datę, więc tutaj wolno być zgrubnym.
 */
export function relativeDayPL(dateStr: string): string {
  const n = daysAgo(dateStr)
  if (n <= 0) return 'dziś'
  if (n === 1) return 'wczoraj'
  if (n <= 6) return parse(dateStr).toLocaleDateString('pl-PL', { weekday: 'long' })
  if (n <= 13) return 'tydzień temu'
  if (n <= 27) return `${Math.floor(n / 7)} tyg. temu`
  // Powyżej roku liczenie miesięcy przestaje cokolwiek mówić („13 mies. temu"),
  // a dokładna data z rokiem i tak jest w linijce niżej.
  if (n >= 365) return 'ponad rok temu'
  const months = Math.floor(n / 30)
  return months <= 1 ? 'miesiąc temu' : `${months} mies. temu`
}

/**
 * Zwięzły wiek wpisu — „3 tyg.", „7 mies.", „2 lata". Używane na liście pieśni
 * w trybie „Dawno niegrane", gdzie liczy się rząd wielkości, nie dokładna data
 * (ta jest w historii śpiewania w arkuszu pieśni).
 */
export function agoLabelPL(dateStr: string): string {
  const n = daysAgo(dateStr)
  if (n <= 0) return 'dziś'
  if (n === 1) return 'wczoraj'
  if (n < 7) return `${n} dni`
  if (n < 31) {
    const w = Math.floor(n / 7)
    return w === 1 ? 'tydzień' : `${w} tyg.`
  }
  if (n < 365) {
    const m = Math.max(1, Math.floor(n / 30))
    return m === 1 ? 'miesiąc' : `${m} mies.`
  }
  const y = Math.floor(n / 365)
  if (y === 1) return 'rok'
  return y <= 4 ? `${y} lata` : `${y} lat`
}

/**
 * „19:00" — bez sekund i bez zera wiodącego w godzinie („9:15", nie „09:15").
 * Postgres zwraca `TIME` jako „19:00:00", ale formularze podają „19:00", więc
 * przyjmujemy oba kształty.
 */
export function formatTimePL(time: string): string {
  const [h, m] = time.split(':')
  return `${Number(h)}:${m}`
}

/** Sortowanie: „9:15" wypada przed „11:00", więc porównujemy wyzerowane godziny. */
export function timeKey(time: string): string {
  const [h, m] = time.split(':')
  return `${h.padStart(2, '0')}:${m}`
}

export interface Now { date: string; time: string }

export function nowLocal(): Now {
  const d = new Date()
  return { date: todayStr(), time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
}

/** Nabożeństwo nie ma godziny końca, więc po tylu godzinach uznajemy je za odbyte. */
const OVER_AFTER_HOURS = 3

/** Czy nabożeństwo jest już odbyte. To zaczęte późnym wieczorem kończy się dopiero po północy. */
export function isOver(service: { date: string; start_time: string }, now: Now): boolean {
  const minutes = (date: string, time: string) => Date.parse(`${date}T${timeKey(time)}:00Z`) / 60_000
  return minutes(now.date, now.time) - minutes(service.date, service.start_time) >= OVER_AFTER_HOURS * 60
}

/**
 * Wspólny porządek nabożeństw: najpierw data, przy remisie godzina. Zwraca
 * wartość dla porządku ROSNĄCEGO (najstarsze pierwsze) — malejący to `-compare`.
 * `created_at` świadomie nie bierze udziału: kolejność dodawania wpisów do apki
 * nie mówi nic o kolejności nabożeństw.
 */
export function compareServices(
  a: { date: string; start_time: string },
  b: { date: string; start_time: string },
): number {
  return a.date.localeCompare(b.date) || timeKey(a.start_time).localeCompare(timeKey(b.start_time))
}
