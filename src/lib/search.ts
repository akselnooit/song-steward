// Szukanie pieśni wpisanym tekstem. Bez importów, żeby testy uruchamiały ten plik wprost.

interface Searchable {
  number: number
  title: string
  author: string | null
  collection: { short_name: string }
}

/** Małe litery bez polskich znaków: na scenie nikt nie przytrzymuje klawisza po „ź". */
export function fold(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l')
}

// NHV to potoczny skrót dodatku do Dróg Pańskich.
const ALIASES: Record<string, string> = { nhv: 'ndp' }

/** „km 12" i „KM12" wskazują zbiór i numer; każde inne zapytanie to zwykłe słowa. */
function parse(query: string) {
  const q = fold(query).trim()
  const [, letters, digits] = /^([a-z]{2,3})\s*(\d+)$/.exec(q) ?? []
  return { q, words: q.split(/\s+/).filter(Boolean), collection: letters && (ALIASES[letters] ?? letters), digits }
}

const folded = new WeakMap<Searchable, { title: string; author: string; collection: string }>()
function textOf(song: Searchable) {
  let text = folded.get(song)
  if (!text) {
    text = { title: fold(song.title), author: fold(song.author ?? ''), collection: fold(song.collection.short_name) }
    folded.set(song, text)
  }
  return text
}

/**
 * Jak dobrze pieśń pasuje do zapytania: 0 = wcale, im więcej, tym lepiej.
 * Dokładny numer wygrywa z numerem, który tylko zawiera te cyfry, a początek
 * tytułu ze słowem w środku.
 */
function score(song: Searchable, { q, words, collection, digits }: ReturnType<typeof parse>): number {
  const { title, author, collection: own } = textOf(song)
  const number = String(song.number)
  if (collection && own === collection && number.startsWith(digits)) return number === digits ? 100 : 80
  if (/^\d+$/.test(q)) {
    if (number === q) return 100
    if (number.startsWith(q)) return 80
    if (number.includes(q)) return 60
  }
  if (title.startsWith(q)) return 50
  if (` ${title}`.includes(` ${q}`)) return 40
  if (title.includes(q)) return 30
  if (words.every(w => title.includes(w))) return 20
  if (words.every(w => title.includes(w) || author.includes(w))) return 10
  return 0
}

/** Pieśni pasujące do zapytania, w dotychczasowej kolejności. Puste zapytanie niczego nie odsiewa. */
export function filterSongs<T extends Searchable>(songs: T[], query: string): T[] {
  const parsed = parse(query)
  return parsed.q ? songs.filter(s => score(s, parsed) > 0) : songs
}

/** Najlepsze trafienia na początku; przy równym dopasowaniu decyduje `tie`. */
export function rankSongs<T extends Searchable>(songs: T[], query: string, tie: (a: T, b: T) => number): T[] {
  const parsed = parse(query)
  if (!parsed.q) return []
  return songs.map(song => ({ song, points: score(song, parsed) }))
    .filter(r => r.points > 0)
    .sort((a, b) => b.points - a.points || tie(a.song, b.song))
    .map(r => r.song)
}
