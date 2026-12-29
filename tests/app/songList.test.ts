import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SongLine } from '../../src/lib/search.ts'
import { chorusQueue, countTags, matchesTags, songStats, sortSongs, type SongStat } from '../../src/lib/songList.ts'

const set = (...ids: string[]) => new Set(ids)

test('tagi: dołączone muszą być wszystkie, wykluczony nie może być żaden', () => {
  const tags = ['krzyz', 'radosc']
  assert.equal(matchesTags(tags, set(), set()), true)
  assert.equal(matchesTags(tags, set('krzyz', 'radosc'), set()), true)
  assert.equal(matchesTags(tags, set('krzyz', 'wiara'), set()), false)
  assert.equal(matchesTags(tags, set(), set('radosc')), false)
  assert.equal(matchesTags(tags, set('krzyz'), set('wiara', 'radosc')), false)
  assert.equal(matchesTags([], set(), set('radosc')), true)
  assert.equal(matchesTags([], set('krzyz'), set()), false)
})

const services = [
  { id: 'n1', date: '2026-01-04', location_id: 'wroclaw' },
  { id: 'n2', date: '2026-03-01', location_id: 'wroclaw' },
  { id: 'n3', date: '2026-05-10', location_id: 'ustron' },
]
const sung = [
  { song_id: 'a', service_id: 'n2' }, { song_id: 'a', service_id: 'n1' }, { song_id: 'a', service_id: 'n3' },
  { song_id: 'b', service_id: 'n3' }, { song_id: 'c', service_id: 'usuniete' },
]

test('statystyki: liczba i ostatnia data, niezależnie od kolejności wpisów', () => {
  const stats = songStats(services, sung)
  assert.deepEqual(stats.get('a'), { count: 3, lastDate: '2026-05-10' })
  assert.deepEqual(stats.get('b'), { count: 1, lastDate: '2026-05-10' })
  assert.equal(stats.has('c'), false)
})

test('statystyki: filtr lokalizacji liczy tylko tamtejsze nabożeństwa', () => {
  const stats = songStats(services, sung, 'wroclaw')
  assert.deepEqual(stats.get('a'), { count: 2, lastDate: '2026-03-01' })
  assert.equal(stats.has('b'), false)
})

const song = (id: string, short_name: string, number: number) => ({ id, number, collection: { short_name } })
const songs = [song('sos1', 'SOS', 1), song('km1', 'KM', 1), song('dp2', 'DP', 2), song('dp1', 'DP', 1)]
const stats = new Map<string, SongStat>([
  ['dp2', { count: 5, lastDate: '2026-06-01' }],
  ['km1', { count: 5, lastDate: '2025-02-01' }],
  ['sos1', { count: 1, lastDate: '2026-01-01' }],
])
const order = (mode: 'number' | 'rare' | 'often') => sortSongs(songs, mode, stats).map(s => s.id)

test('kolejność: numer, a przy równym numerze zbiór DP, KM, SOS', () => {
  assert.deepEqual(order('number'), ['dp1', 'km1', 'sos1', 'dp2'])
})

test('kolejność: „Dawno" zaczyna od nigdy nieśpiewanych, „Często" od najczęstszych', () => {
  assert.deepEqual(order('rare'), ['dp1', 'km1', 'sos1', 'dp2'])
  assert.deepEqual(order('often'), ['km1', 'dp2', 'sos1', 'dp1'])
})

test('kolejność: sortowanie nie zmienia listy, którą dostało', () => {
  const before = songs.map(s => s.id)
  order('often')
  assert.deepEqual(songs.map(s => s.id), before)
})

test('refreny do dopisania: od najczęściej śpiewanych, bez gotowych i niepotrzebnych, odłożone na końcu', () => {
  const verse: SongLine = { part: 'verse', language: 'no', text: 'Vers' }, chorus: SongLine = { part: 'chorus', language: 'pl', text: 'Refren' }
  const row = (s: typeof songs[number], lines: SongLine[] = [verse], needs_chorus = true) => ({ ...s, lines, needs_chorus })
  const [sos1, km1, dp2, dp1] = songs
  const queue = (rows: ReturnType<typeof row>[], skipped: string[] = []) => chorusQueue(rows, stats, skipped).map(s => s.id)

  assert.deepEqual(queue([row(sos1), row(km1), row(dp2), row(dp1)]), ['km1', 'dp2', 'sos1', 'dp1'])
  assert.deepEqual(queue([row(sos1), row(km1, [verse, chorus]), row(dp2, [], false), row(dp1)]), ['sos1', 'dp1'])
  assert.deepEqual(queue([row(sos1), row(km1), row(dp2), row(dp1)], ['dp2', 'gotowa', 'km1']), ['sos1', 'dp1', 'dp2', 'km1'])
})

test('podpowiedzi: tagi od najczęstszego', () => {
  assert.deepEqual(countTags([{ tagIds: ['x', 'y'] }, { tagIds: ['y'] }, { tagIds: [] }]), [{ id: 'y', count: 2 }, { id: 'x', count: 1 }])
})
