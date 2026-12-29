// Które spotkania z kalendarza zboru podpowiadać i z jaką kategorią. Czyste funkcje, bez AI:
// decyduje historia nabożeństw, a przy nowych tytułach słowa w tytule.

/** Spotkanie z kalendarza. `start` to „GG:MM". */
export interface Meeting { key: string; place: string; date: string; start: string; title: string }
/** Nabożeństwo zapisane w aplikacji. */
export interface Recorded { date: string; start: string; place: string; category: string }
export interface Suggestion extends Meeting { category: string | null }

const DAYS_AHEAD = 30
/** Zespół bywa wpisywany godzinę wcześniej lub później niż kalendarz, np. gdy najpierw jest kawa. */
const SAME_MEETING_MINUTES = 60
/** Od tylu powtórzeń historia tytułu mówi więcej niż jego słowa. Liczą się tylko ostatnie, bo zwyczaje się zmieniają. */
const KNOWN_AFTER = 4
const REMEMBERED = 12
const RECORDED_SHARE = 0.25

/** Na pewno nabożeństwo, nawet jeśli w tym miejscu nikt go jeszcze nie zapisywał. */
const SURE_WORDS = /nabozen|mote\b/
const SERVICE_WORDS = /magas|magaz|kon[cs]ert|\bgall?a\b|wigilijk|gwiazdk|temakveld|wieczor tematyczny|uroczyst|\bfest|^mlodziezowe$|chrzest|sing.?along/
const OTHER_WORDS = /\bprob[ay]\b|przygotowan|wynajem|rezerwac|sprzata|webinar|zapis/

const CATEGORY_WORDS: [category: string, words: RegExp][] = [
  ['BUK', /\bbuk\b/],
  ['Magasinet', /magas|magaz/],
  ['Sing-Along', /sing.?along/],
  ['Uroczystość', /\bfest|\bgall?a\b|kon[cs]ert|wigilijk|gwiazdk|uroczyst|swieto/],
  ['Braterskie', /\bbrac|bratersk|\bbrodre/],
  ['Młodzieżowe', /mlodziez|ungdom/],
]

/** Małe litery bez ogonków, także norweskich, żeby wzorce wyżej były krótkie. */
export const plain = (text: string) =>
  text.toLowerCase().replaceAll('ł', 'l').replaceAll('ø', 'o').normalize('NFD').replace(/[\u0300-\u036f]/g, '')

/** „Sprzątanie gr. 2" i „Sprzątanie gr. 3" to ten sam zwyczaj. */
const titleKey = (title: string) => plain(title).replace(/[^a-z]+/g, ' ').trim()

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** Aplikacja zna tylko pełne kwadranse. */
export function quarter(time: string): string {
  const m = Math.floor(minutes(time) / 15) * 15
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

function mostFrequent(values: string[]): string | undefined {
  const counts = new Map<string, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
}

/**
 * Propozycje na najbliższe tygodnie. `history` to nabożeństwa z okresu, z którego są spotkania,
 * a `accepted` to klucze już przyjętych: zostają na liście, żeby zauważyć zmianę godziny.
 */
export function suggest(
  meetings: Meeting[], history: Recorded[], categories: string[], accepted: ReadonlySet<string>, today: string,
): Suggestion[] {
  const recordedAs = (m: Meeting) => history
    .filter(s => s.place === m.place && s.date === m.date)
    .map(s => ({ category: s.category, apart: Math.abs(minutes(s.start) - minutes(m.start)) }))
    .filter(s => s.apart <= SAME_MEETING_MINUTES)
    .sort((a, b) => a.apart - b.apart)[0]?.category

  // Dla każdego tytułu w danym miejscu: jak często stawał się nabożeństwem i jakim.
  const habits = new Map<string, { date: string; category: string | undefined }[]>()
  const habitOf = (m: Meeting) => habits.get(`${m.place} ${titleKey(m.title)}`) ?? []
  for (const m of meetings.filter(m => m.date < today).sort((a, b) => a.date.localeCompare(b.date))) {
    habits.set(`${m.place} ${titleKey(m.title)}`, [...habitOf(m), { date: m.date, category: recordedAs(m) }].slice(-REMEMBERED))
  }

  const isWorthShowing = (m: Meeting) => {
    const title = plain(m.title)
    if (SURE_WORDS.test(title) && !OTHER_WORDS.test(title)) return true
    const habit = habitOf(m)
    if (habit.length >= KNOWN_AFTER) return habit.filter(h => h.category).length / habit.length >= RECORDED_SHARE
    return SERVICE_WORDS.test(title) && !OTHER_WORDS.test(title)
  }

  const categoryOf = (m: Meeting): string | null => {
    const day = weekday(m.date)
    const sameTitle = habitOf(m).flatMap(h => h.category && weekday(h.date) === day ? [h.category] : [])
    const sameDay = history.filter(s => s.place === m.place && weekday(s.date) === day).sort((a, b) => b.date.localeCompare(a.date))
    const guesses = [
      mostFrequent(sameTitle),
      CATEGORY_WORDS.find(([, words]) => words.test(plain(m.title)))?.[0],
      mostFrequent(sameDay.slice(0, 6).map(s => s.category)),
      'Ogólne',
    ]
    return guesses.find(g => g && categories.includes(g)) ?? null
  }

  const chosen = new Map<string, Meeting>()
  for (const m of meetings) {
    if (m.date < today) continue
    const linked = accepted.has(m.key)
    if (!linked && (m.date > addDays(today, DAYS_AHEAD) || !isWorthShowing(m))) continue
    // Jedno miejsce i jedna godzina to jedno nabożeństwo, nawet jeśli kalendarz ma dwa wpisy.
    const slot = `${m.place} ${m.date} ${m.start}`
    if (linked || !chosen.has(slot)) chosen.set(slot, m)
  }
  return [...chosen.values()].map(m => ({ ...m, category: categoryOf(m) }))
}
