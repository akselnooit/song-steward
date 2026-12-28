import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filterSongs, fold, rankSongs } from '../../src/lib/search.ts'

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
