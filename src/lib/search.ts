// Szukanie pieśni wpisanym tekstem. Bez importów, żeby testy uruchamiały ten plik wprost.

/** Wers do szukania: norweski początek albo refren. Przy pieśni go nie widać, tylko w wynikach. */
export interface SongLine {
  part: 'verse' | 'chorus'
  language: string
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
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l').replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss')
}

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
  if (` ${title}`.includes(` ${q}`)) return 45
  if (title.includes(q)) return 40
  if (words.every(w => title.includes(w))) return 35
  if (words.every(w => title.includes(w) || author.includes(w))) return 10
  return 0
}

/** Krótszy wpis pasowałby w dwóch językach do połowy śpiewnika. */
const LINE_FROM = 3

/** Wers liczy się od początku słowa i zawsze mniej niż trafiony tytuł. */
function lineScore(line: string, { q, words }: ReturnType<typeof parse>): number {
  if (q.length < LINE_FROM) return 0
  if (line.startsWith(q)) return 30
  if (` ${line}`.includes(` ${q}`)) return 25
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

export interface LineHit {
  part: SongLine['part'] | 'lyrics'
  language: string
  /** Cały wers w kawałkach; `hit` ma każde słowo, które pasuje do wpisanego tekstu. */
  pieces: { text: string; hit: boolean }[]
}

/** Wers, który sprawił, że pieśń jest w wynikach. `null`, gdy wystarczył tytuł, autor albo numer. */
export function lineHit(song: Searchable, query: string): LineHit | null {
  const parsed = parse(query)
  const line = parsed.q ? match(song, parsed).line : undefined
  if (!line) return null
  const pieces = piecesOf(line.text).map(text => ({ text, hit: parsed.words.some(w => fold(text).startsWith(w)) }))
  return { part: line.part, language: line.language, pieces }
}

/** Słowa i to, co między nimi. */
const piecesOf = (text: string) => text.split(/([^\p{L}\p{N}\p{M}]+)/u).filter(Boolean)

// ── Tekst pieśni ─────────────────────────────────────────────────

/** Czego szukać w tekstach pieśni. `null` przy numerze: ten zna już telefon i nic na niego nie czeka. */
export function lyricsQuery(query: string): string | null {
  const { q, digits } = parse(query)
  return q.length < LINE_FROM || digits || /^\d+$/.test(q) ? null : q
}

/** Tyle innych słów może stać między wpisanymi. Tak samo liczy `search_lyrics` w bazie. */
const WORDS_BETWEEN = 3

/**
 * Wers tekstu, w którym zaczyna się wpisany fragment: te same słowa w tej samej kolejności, każde
 * co najmniej zaczęte. `null`, gdy tekst go nie zawiera.
 */
export function lyricHit({ language, body }: { language: string; body: string }, query: string): LineHit | null {
  const { words } = parse(query)
  if (words.length === 0) return null
  const lines = body.split('\n').map(piecesOf)
  // Jedno słowo w tekście może dać po złożeniu kilka („l'eau"), więc każde pamięta swój kawałek.
  const said = lines.flatMap((pieces, line) => pieces.flatMap((text, piece) =>
    plain(text).split(' ').filter(Boolean).map(word => ({ word, line, piece }))))

  const deadEnds = new Set<string>()   // powtarzane „alleluja" miałoby bez tego tysiące ścieżek
  const follow = (at: number, i: number): number[] | null => {
    if (!said[at]?.word.startsWith(words[i]) || deadEnds.has(`${at}:${i}`)) return null
    if (i === words.length - 1) return [at]
    for (let next = at + 1; next <= at + 1 + WORDS_BETWEEN; next++) {
      const rest = follow(next, i + 1)
      if (rest) return [at, ...rest]
    }
    deadEnds.add(`${at}:${i}`)
    return null
  }
  const width = (at: number[]) => at[at.length - 1] - at[0]
  const found = said.map((_, at) => follow(at, 0)).filter(f => f !== null)
    // Najciaśniejsze trafienie: słowa wpisane dokładnie tak, jak stoją, wygrywają z rozrzuconymi.
    .sort((a, b) => width(a) - width(b))[0]
  if (!found) return null
  const { line } = said[found[0]]
  const marked = new Set(found.filter(at => said[at].line === line).map(at => said[at].piece))
  return { part: 'lyrics', language, pieces: lines[line].map((text, i) => ({ text, hit: marked.has(i) })) }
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
