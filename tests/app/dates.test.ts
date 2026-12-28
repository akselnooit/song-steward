import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { agoLabelPL, compareServices, formatTimePL, relativeDayPL, shortDatePL, timeKey, todayStr } from '../../src/lib/dates.ts'

// Zegar stoi późnym wieczorem, bo wtedy najłatwiej pomylić dzień.
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 28, 23, 30) }))
afterEach(() => mock.timers.reset())

test('daty: dziś według zegara w telefonie, nie UTC', () => {
  assert.equal(todayStr(), '2026-12-28')
  mock.timers.setTime(new Date(2027, 0, 1, 0, 15).getTime())
  assert.equal(todayStr(), '2027-01-01')
})

test('daty: jak dawno śpiewana', () => {
  const labels = { '2026-12-28': 'dziś', '2026-12-27': 'wczoraj', '2026-12-23': '5 dni', '2026-12-20': 'tydzień', '2026-12-07': '3 tyg.', '2026-11-20': 'miesiąc', '2026-05-28': '7 mies.', '2025-12-01': 'rok', '2024-12-01': '2 lata', '2021-01-01': '5 lat' }
  for (const [date, label] of Object.entries(labels)) assert.equal(agoLabelPL(date), label, date)
})

test('daty: kafelek „Ostatnio odbyte"', () => {
  const labels = { '2026-12-27': 'wczoraj', '2026-12-24': 'czwartek', '2026-12-18': 'tydzień temu', '2026-12-10': '2 tyg. temu', '2026-11-20': 'miesiąc temu', '2026-08-01': '4 mies. temu', '2025-06-01': 'ponad rok temu' }
  for (const [date, label] of Object.entries(labels)) assert.equal(relativeDayPL(date), label, date)
  assert.equal(shortDatePL('2026-12-24'), '24.12')
  assert.equal(shortDatePL('2025-12-24'), '24.12.25')
})

test('godziny: zapis z bazy i z formularza znaczy to samo', () => {
  assert.equal(timeKey('9:15'), timeKey('09:15:00'))
  assert.equal(formatTimePL('09:15:00'), '9:15')
})

test('nabożeństwa: najpierw data, potem godzina', () => {
  const at = (date: string, start_time: string) => ({ date, start_time })
  const list = [at('2026-12-28', '19:00:00'), at('2026-12-28', '9:15'), at('2026-12-27', '20:00')]
  assert.deepEqual([...list].sort(compareServices).map(s => s.start_time), ['20:00', '9:15', '19:00:00'])
})
