import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decisionLabel, sortLyrics, withoutProposals, withProposalsBack } from '../../src/lib/proposals.ts'

const song = (id: string, ...proposals: string[]) => ({ id, tag_proposals: proposals.map(p => ({ id: p })) })
const songs = [song('a', 'a1', 'a2'), song('b', 'b1'), song('c', 'c1')]
const brief = (list: typeof songs) => list.map(s => `${s.id}:${s.tag_proposals.map(p => p.id)}`)

test('propozycje: po decyzji znikają, a pieśń zostaje, dopóki coś jeszcze czeka', () => {
  assert.deepEqual(brief(withoutProposals(songs, new Set(['a1', 'b1']))), ['a:a2', 'c:c1'])
  assert.deepEqual(brief(songs), ['a:a1,a2', 'b:b1', 'c:c1'])
})

test('propozycje: cofnięcie przywraca tylko wskazane, na dawne miejsce', () => {
  const left = withoutProposals(songs, new Set(['a1', 'b1', 'c1']))
  assert.deepEqual(brief(withProposalsBack(left, songs, new Set(['a1', 'b1']))), ['a:a1,a2', 'b:b1'])
  assert.deepEqual(brief(withProposalsBack([], songs, new Set(['c1']))), ['c:c1'])
})

test('propozycje: cofnięcie nie gubi pieśni, które doszły w międzyczasie', () => {
  assert.deepEqual(brief(withProposalsBack([song('nowa', 'n1')], [song('a', 'a1')], new Set(['a1']))), ['a:a1', 'nowa:n1'])
})

test('propozycje: przycisk mówi, co się stanie', () => {
  assert.equal(decisionLabel(1, 0), 'Zatwierdź')
  assert.equal(decisionLabel(4, 0), 'Zatwierdź wszystko (4)')
  assert.equal(decisionLabel(3, 1), 'Zatwierdź 3, odrzuć 1')
  assert.equal(decisionLabel(0, 1), 'Odrzuć')
  assert.equal(decisionLabel(0, 3), 'Odrzuć wszystko')
})

test('teksty pieśni: porządkuje języki bez zmieniania wejściowej tablicy', () => {
  const input = ['nl', 'en', 'pl', 'de', 'no', 'sv'].map(language => ({ language, body: language }))
  const sorted = sortLyrics(input)
  assert.deepEqual(sorted.map(l => l.language), ['pl', 'no', 'en', 'de', 'nl', 'sv'])
  assert.deepEqual(input.map(l => l.language), ['nl', 'en', 'pl', 'de', 'no', 'sv'])
})
