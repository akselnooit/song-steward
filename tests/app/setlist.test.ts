import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byUsage, clashingService, inOrder, nextOrder, orderChanges } from '../../src/lib/setlist.ts'

const row = (id: string, status: 'planned' | 'sung', song_order: number | null) => ({ id, status, song_order })
const rows = [row('p-bez', 'planned', null), row('p2', 'planned', 7), row('s1', 'sung', 3), row('p1', 'planned', 2), row('s-bez', 'sung', null), row('p-bez2', 'planned', null)]
const ids = (list: { id: string }[]) => list.map(r => r.id)

test('zestaw: zaplanowane bez kolejności na końcu, zaśpiewane bez kolejności na początku', () => {
  assert.deepEqual(ids(inOrder(rows, 'planned')), ['p1', 'p2', 'p-bez', 'p-bez2'])
  assert.deepEqual(ids(inOrder(rows, 'sung')), ['s-bez', 's1'])
})

test('zestaw: nowa pieśń trafia za ostatnią, także gdy po usunięciach są luki', () => {
  assert.equal(nextOrder(rows, 'planned'), 8)
  assert.equal(nextOrder(rows, 'sung'), 4)
  assert.equal(nextOrder([], 'sung'), 0)
})

test('zestaw: po przeciągnięciu zapisujemy tylko pieśni, które zmieniły miejsce', () => {
  const list = [row('a', 'planned', 0), row('c', 'planned', 2), row('b', 'planned', 1), row('d', 'planned', 3)]
  assert.deepEqual(orderChanges(list), [{ id: 'c', song_order: 1 }, { id: 'b', song_order: 2 }])
  assert.deepEqual(orderChanges(inOrder(list, 'planned')), [])
})

const services = [
  { id: 'n1', date: '2026-12-27', start_time: '11:00:00', location_id: 'w', category_id: 'ogolne' },
  { id: 'n2', date: '2026-12-27', start_time: '19:00:00', location_id: 'w', category_id: 'mlodziez' },
  { id: 'n3', date: '2026-12-28', start_time: '19:00:00', location_id: 'w', category_id: 'ogolne' },
]

test('termin: koliduje ta sama data, godzina i lokalizacja', () => {
  const slot = { date: '2026-12-27', time: '19:00', locationId: 'w' }
  assert.equal(clashingService(services, slot)?.id, 'n2')
  assert.equal(clashingService(services, { ...slot, time: '18:45' }), undefined)
  assert.equal(clashingService(services, { ...slot, locationId: 'u' }), undefined)
  assert.equal(clashingService(services, { ...slot, time: null }), undefined)
  assert.equal(clashingService(services, slot, 'n2'), undefined)
})

test('kategorie: najczęściej używane pierwsze, potem alfabet', () => {
  const categories = ['ogolne', 'srodowe', 'braterskie', 'mlodziez'].map(id => ({ id, name: id }))
  assert.deepEqual(ids(byUsage(categories, services)), ['ogolne', 'mlodziez', 'braterskie', 'srodowe'])
})
