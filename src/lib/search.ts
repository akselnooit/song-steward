// Szukanie pieśni wpisanym tekstem. Bez importów, żeby testy uruchamiały ten plik wprost.

/** Wers do szukania: norweski początek albo refren. Przy pieśni go nie widać, tylko w wynikach. */
export interface SongLine {
  part: 'verse' | 'chorus'
  language: 'pl' | 'no'
  text: string
}

interface Searchable {
  number: number
  title: string
  author: string | null
  collection: { short_name: string }
  lines?: SongLine[]
}

/** Małe litery bez polskich i norweskich znaków: na scenie nikt nie przytrzymuje klawisza po „ź". */
export function fold(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l').replace(/ø/g, 'o').replace(/æ/g, 'ae')
}

/** Pierwszy niepusty wers wklejonego tekstu. */
export const firstLine = (text: string) => text.split(/[\r\n]+/).map(l => l.trim()).find(Boolean) ?? ''

/** Same słowa: z pamięci nikt nie wpisuje przecinków. */
const plain = (text: string) => fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

// NHV to potoczny skrót dodatku do Dróg Pańskich.
const ALIASES: Record<string, string> = { nhv: 'ndp' }

/** „km 12" i „KM12" wskazują zbiór i numer; każde inne zapytanie to zwykłe słowa. */
function parse(query: string) {
  const q = plain(query)
  const [, letters, digits] = /^([a-z]{2,3})\s*(\d+)$/.exec(q) ?? []
  return { q, words: q.split(/\s+/).filter(Boolean), collection: letters && (ALIASES[letters] ?? letters), digits }
}

const folded = new WeakMap<Searchable, { title: string; author: string; collection: string; lines: string[] }>()
function textOf(song: Searchable) {
  let text = folded.get(song)
  if (!text) {
    text = {
      title: plain(song.title), author: plain(song.author ?? ''), collection: fold(song.collection.short_name),
      lines: (song.lines ?? []).map(l => plain(l.text)),
    }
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

/** Krótszy wpis pasowałby w dwóch językach do połowy śpiewnika. */
const LINE_FROM = 3

/** Wers liczy się od początku słowa i zawsze trochę mniej niż tak samo dobrze trafiony tytuł. */
function lineScore(line: string, { q, words }: ReturnType<typeof parse>): number {
  if (q.length < LINE_FROM) return 0
  if (line.startsWith(q)) return 45
  if (` ${line}`.includes(` ${q}`)) return 35
  return words.every(w => ` ${line}`.includes(` ${w}`)) ? 15 : 0
}

/** Najlepsze trafienie. `line` jest tylko wtedy, gdy to wers, a nie tytuł, pasuje najlepiej. */
function match(song: Searchable, parsed: ReturnType<typeof parse>): { points: number; line?: SongLine } {
  let best: { points: number; line?: SongLine } = { points: score(song, parsed) }
  textOf(song).lines.forEach((text, i) => {
    const points = lineScore(text, parsed)
    if (points > best.points) best = { points, line: song.lines![i] }
  })
  return best
}

export interface LineHit extends Omit<SongLine, 'text'> {
  /** Cały wers w kawałkach; `hit` ma każde słowo, które pasuje do wpisanego tekstu. */
  pieces: { text: string; hit: boolean }[]
}

/** Wers, który sprawił, że pieśń jest w wynikach. `null`, gdy wystarczył tytuł, autor albo numer. */
export function lineHit(song: Searchable, query: string): LineHit | null {
  const parsed = parse(query)
  const line = parsed.q ? match(song, parsed).line : undefined
  if (!line) return null
  const pieces = line.text.split(/([^\p{L}\p{N}\p{M}]+)/u).filter(Boolean)
    .map(text => ({ text, hit: parsed.words.some(w => fold(text).startsWith(w)) }))
  return { part: line.part, language: line.language, pieces }
}

/** Pieśni pasujące do zapytania, w dotychczasowej kolejności. Puste zapytanie niczego nie odsiewa. */
export function filterSongs<T extends Searchable>(songs: T[], query: string): T[] {
  const parsed = parse(query)
  return parsed.q ? songs.filter(s => match(s, parsed).points > 0) : songs
}

/** Najlepsze trafienia na początku; przy równym dopasowaniu decyduje `tie`. */
export function rankSongs<T extends Searchable>(songs: T[], query: string, tie: (a: T, b: T) => number): T[] {
  const parsed = parse(query)
  if (!parsed.q) return []
  return songs.map(song => ({ song, points: match(song, parsed).points }))
    .filter(r => r.points > 0)
    .sort((a, b) => b.points - a.points || tie(a.song, b.song))
    .map(r => r.song)
}
