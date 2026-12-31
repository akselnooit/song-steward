import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filterSongs, fold, lineHit, lyricHit, lyricsQuery, rankSongs, type SongLine } from '../../src/lib/search.ts'

const song = (short_name: string, number: number, title: string, author: string | null = null) =>
  ({ number, title, author, collection: { short_name } })
const songs = [
  song('DP', 12, 'Droga w dolinie'),
  song('KM', 12, 'Źródło łaski', 'Jan Żak'),
  song('KM', 120, 'Pieśń poranna'),
  song('DP', 112, 'U źródła stoję'),
  song('NDP', 3, 'Światło'),
  song('DP', 7, 'Kto ma źródło'),
]
const ids = (list: typeof songs) => list.map(s => `${s.collection.short_name}${s.number}`)
const byNumber = (a: typeof songs[number], b: typeof songs[number]) => a.number - b.number
const find = (q: string) => ids(rankSongs(songs, q, byNumber))

test('szukanie: polskie znaki i wielkość liter nie mają znaczenia', () => {
  assert.equal(fold('ZAŻÓŁĆ gęślą jaźń'), 'zazolc gesla jazn')
  assert.deepEqual(find('zrodlo'), find('Źródło'))
  assert.deepEqual(find('zrodlo'), ['KM12', 'DP7'])
  assert.deepEqual(find('zak'), ['KM12'])
})

test('szukanie: zbiór z numerem, ze spacją i bez', () => {
  assert.deepEqual(find('km 12'), ['KM12', 'KM120'])
  assert.deepEqual(find('KM12'), ['KM12', 'KM120'])
  assert.deepEqual(find('nhv 3'), ['NDP3'])
  assert.deepEqual(find('dp 999'), [])
})

test('szukanie: dokładny numer jest pierwszy, a numer w środku ostatni', () => {
  assert.deepEqual(find('12'), ['DP12', 'KM12', 'KM120', 'DP112'])
})

test('szukanie: początek tytułu przed środkiem, słowa w dowolnej kolejności', () => {
  assert.deepEqual(find('dro'), ['DP12'])
  assert.deepEqual(find('laski zrodlo'), ['KM12'])
  assert.deepEqual(find('zrodl'), ['KM12', 'DP7', 'DP112'])
})

test('szukanie: puste pole niczego nie proponuje i niczego nie odsiewa', () => {
  assert.deepEqual(find('  '), [])
  assert.equal(filterSongs(songs, ' ').length, songs.length)
  assert.deepEqual(ids(filterSongs(songs, 'zrodl')), ['KM12', 'DP112', 'DP7'])
})

// Wersy zmyślone: repozytorium jest publiczne, więc nie ma tu prawdziwych tekstów.
const line = (part: SongLine['part'], language: SongLine['language'], text: string): SongLine => ({ part, language, text })
const withLines = [
  { ...song('DP', 1, 'Rower stoi w sieni'), lines: [line('verse', 'no', 'Sykkelen står i gangen, så grønn og fin'), line('chorus', 'pl', 'Hej, jedziemy nad jezioro!')] },
  { ...song('DP', 2, 'Jezioro o świcie'), lines: [line('chorus', 'no', 'Ærlig talt, båten er grønn')] },
  { ...song('DP', 3, 'Kawa stygnie'), lines: [] },
]
const findLine = (q: string) => ids(rankSongs(withLines, q, byNumber))
const marked = (q: string, i: number) => lineHit(withLines[i], q)?.pieces.filter(p => p.hit).map(p => p.text)

test('szukanie: norweski początek i refren, bez przecinków i norweskich znaków', () => {
  assert.deepEqual(findLine('sykkelen star i gangen sa gronn'), ['DP1'])
  assert.deepEqual(findLine('hej jedziemy'), ['DP1'])
  assert.deepEqual(findLine('aerlig talt baten'), ['DP2'])
  assert.deepEqual(ids(filterSongs(withLines, 'grønn')), ['DP1', 'DP2'])
})

test('szukanie: tytuł jest przed wersem, a dwie litery nie wystarczą, żeby trafić w wers', () => {
  assert.deepEqual(findLine('jezioro'), ['DP2', 'DP1'])
  assert.deepEqual(findLine('sy'), [])
  assert.deepEqual(findLine('ykkelen'), [])   // wers liczy się od początku słowa
})

test('szukanie: każdy tytuł jest przed każdym wersem', () => {
  const both = [{ ...song('DP', 1, 'Rower'), lines: [line('chorus', 'pl', 'Nad jezioro jedziemy')] }, song('DP', 2, 'Jedziemy dziś nad ciche jezioro')]
  assert.deepEqual(ids(rankSongs(both, 'nad jezioro', byNumber)), ['DP2', 'DP1'])
})

test('tekst pieśni: słowa w tej samej kolejności, najwyżej trzy inne między nimi', () => {
  const body = '1.\nRower stoi w sieni,\na Kot śpi mocno na ławce.\n\nKot śpi na dachu'
  const at = (q: string) => lyricHit({ language: 'pl', body }, q)?.pieces
  const text = (q: string) => at(q)?.map(p => p.text).join('')
  assert.equal(text('stoi w sien'), 'Rower stoi w sieni,')
  assert.deepEqual(at('rower sieni')?.filter(p => p.hit).map(p => p.text), ['Rower', 'sieni'])
  assert.equal(text('kot spi na'), 'Kot śpi na dachu', 'dokładne wygrywa z rozrzuconym')
  assert.equal(text('sieni a kot'), 'Rower stoi w sieni,', 'fragment może przejść do następnego wersu')
  assert.equal(at('sieni rower'), undefined, 'kolejność ma znaczenie')
  assert.equal(at('rower kot'), undefined, 'za daleko od siebie')
  assert.equal(at('ower'), undefined)
  assert.equal(lyricHit({ language: 'pl', body: 'alleluja '.repeat(300) }, 'alleluja '.repeat(20) + 'nie'), null)
})

test('tekst pieśni: numer nie czeka na bazę', () => {
  assert.deepEqual(['12', 'km 12', 'KM12', 'ko', ' '].map(lyricsQuery), [null, null, null, null, null])
  assert.equal(lyricsQuery('Kot, śpi'), 'kot spi')
})

test('szukanie: pokazuje trafiony wers, ale tylko gdy to nie tytuł pasuje najlepiej', () => {
  assert.deepEqual(marked('star i gang', 0), ['står', 'i', 'gangen'])
  assert.equal(lineHit(withLines[0], 'nad jezioro')?.part, 'chorus')
  assert.equal(lineHit(withLines[0], 'nad jezioro')?.pieces.map(p => p.text).join(''), 'Hej, jedziemy nad jezioro!')
  assert.equal(lineHit(withLines[1], 'jezioro'), null)
  assert.equal(lineHit(withLines[0], ''), null)
  assert.equal(lineHit(withLines[2], 'kawa'), null)
})

test('szukanie: inne języki (en, de z ß, nl)', () => {
  const multi = [
    { ...song('KM', 10, 'Rower'), lines: [line('chorus', 'en', 'Ride the bicycle along the lake')] },
    { ...song('KM', 11, 'Droga'), lines: [line('chorus', 'de', 'Die Straße führt zum See')] },
    { ...song('KM', 12, 'Kawa'), lines: [line('chorus', 'nl', 'Drink een kopje koffie')] },
  ]
  assert.deepEqual(ids(rankSongs(multi, 'bicycle', byNumber)), ['KM10'])
  assert.equal(lineHit(multi[0], 'bicycle')?.language, 'en')
  assert.deepEqual(ids(rankSongs(multi, 'strasse fuhrt', byNumber)), ['KM11'])
  assert.equal(lineHit(multi[1], 'strasse')?.language, 'de')
  assert.deepEqual(ids(rankSongs(multi, 'kopje koffie', byNumber)), ['KM12'])
  assert.equal(lineHit(multi[2], 'koffie')?.language, 'nl')
})
