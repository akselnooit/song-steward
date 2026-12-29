import assert from 'node:assert/strict'
import { test } from 'node:test'
import { askedLabel, callsLabel, endedLabel } from '../../src/lib/connections.ts'

test('dziennik mówi po polsku, o co pytał program, i pomija to, co nic nie znaczy', () => {
  assert.equal(askedLabel({ leader: 'Anna', not_led_by: 'ja', offset: 0, tags: [] }), 'prowadzący: Anna · bez pieśni, które podaje: ja')
  assert.equal(askedLabel({ group_by: ['leader', 'month'], sort: 'group', offset: 100 }), 'podział: prowadzący, miesiąc · kolejność: według podziału · pominięte wiersze: 100')
  // Słowa pytającego zostają dosłownie, a nieznane pole nie znika.
  assert.equal(askedLabel({ text: 'song', with_tags: true, nowe_pole: 'x' }), 'szukany tekst: song · z tagami: tak · nowe_pole: x')
  assert.equal(askedLabel({}), '')
})

test('odmiana i powód zakończenia', () => {
  assert.deepEqual([1, 3, 5, 12, 22].map(callsLabel), ['1 użycie', '3 użycia', '5 użyć', '12 użyć', '22 użycia'])
  assert.equal(endedLabel({ endedBy: null }), null)
  assert.match(endedLabel({ endedBy: 'misuse' })!, /starego klucza/)
})
