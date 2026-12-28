import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupServices } from '../../src/lib/serviceList.ts'

const at = (id: string, date: string, start_time = '19:00:00') => ({ id, date, start_time })
const ids = (list: { id: string }[]) => list.map(s => s.id)

test('nabożeństwa: nadchodzące od najbliższego, dzisiejsze wśród nich także wieczorem', () => {
  const { upcoming } = groupServices([at('za-tydzien', '2027-01-04'), at('dzis-19', '2026-12-28'), at('dzis-9', '2026-12-28', '09:15:00'), at('wczoraj', '2026-12-27')], '2026-12-28')
  assert.deepEqual(ids(upcoming), ['dzis-9', 'dzis-19', 'za-tydzien'])
})

test('nabożeństwa: minione w miesiącach od najnowszego, bez mieszania lat', () => {
  const { months } = groupServices([at('a', '2025-12-05'), at('b', '2026-12-01'), at('c', '2026-12-27', '11:00:00'), at('d', '2026-12-27'), at('e', '2026-11-30')], '2026-12-28')
  assert.deepEqual(months.map(m => [m.month, ids(m.services)]), [['2026-12', ['d', 'c', 'b']], ['2026-11', ['e']], ['2025-12', ['a']]])
})
