import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isOver } from '../../src/lib/dates.ts'
import { groupServices } from '../../src/lib/serviceList.ts'

const at = (id: string, date: string, start_time = '19:00:00') => ({ id, date, start_time })
const ids = (list: { id: string }[]) => list.map(s => s.id)

const at20 = { date: '2026-12-28', time: '20:00' }

test('nabożeństwa: nadchodzące od najbliższego razem z trwającym, a poranne już wśród odbytych', () => {
  const { upcoming, months } = groupServices([at('za-tydzien', '2027-01-04'), at('dzis-19', '2026-12-28'), at('dzis-9', '2026-12-28', '09:15:00'), at('wczoraj', '2026-12-27')], at20)
  assert.deepEqual(ids(upcoming), ['dzis-19', 'za-tydzien'])
  assert.deepEqual(ids(months[0].services), ['dzis-9', 'wczoraj'])
})

test('nabożeństwa: minione w miesiącach od najnowszego, bez mieszania lat', () => {
  const { months } = groupServices([at('a', '2025-12-05'), at('b', '2026-12-01'), at('c', '2026-12-27', '11:00:00'), at('d', '2026-12-27'), at('e', '2026-11-30')], at20)
  assert.deepEqual(months.map(m => [m.month, ids(m.services)]), [['2026-12', ['d', 'c', 'b']], ['2026-11', ['e']], ['2025-12', ['a']]])
})

test('nabożeństwo jest odbyte dokładnie po trzech godzinach, także gdy trwa przez północ', () => {
  const over = (start_time: string, date: string, time: string) => isOver({ date: '2026-12-31', start_time }, { date, time })
  assert.deepEqual([over('15:00:00', '2026-12-31', '17:59'), over('15:00:00', '2026-12-31', '18:00')], [false, true])
  assert.deepEqual([over('23:00:00', '2027-01-01', '01:59'), over('23:00:00', '2027-01-01', '02:00')], [false, true])
  assert.deepEqual([over('9:15', '2026-12-31', '08:00'), over('9:15', '2026-12-30', '23:00'), over('9:15', '2027-01-01', '09:00')], [false, false, true])
})
