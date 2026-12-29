import assert from 'node:assert/strict'
import { test } from 'node:test'
import { churchEvents, withoutEventName, type CalendarEntry } from '../../server/events.ts'
import { rangePL } from '../../src/lib/dates.ts'
import { byEvent, eventOf, gathering, sungAtEvent } from '../../src/lib/events.ts'
import { kindOf, nameOf } from '../../src/lib/serviceName.ts'

// ── Serwer: które wpisy z kalendarza są wydarzeniami ─────────────

const LOCATIONS = ['Brunstad', 'Majorka', 'Ukraina', 'Ustroń', 'Wrocław']
const WITH_CALENDAR = new Set(['Brunstad', 'Ustroń', 'Wrocław'])
let next = 0
const entry = (title: string, from: string, to: string, ...places: string[]): CalendarEntry => ({ key: `e${next++}`, title, from, to, places })
const found = (...entries: CalendarEntry[]) => churchEvents(entries, LOCATIONS, WITH_CALENDAR).map(e => `${e.name} @ ${e.places.join(', ')}`)

test('wydarzenia: obozy, konferencje i odwiedziny tak, wynajem, ferie i jeden dzień nie', () => {
  assert.deepEqual(found(
    entry('BUK Obóz noworoczny', '2026-12-28', '2027-01-01', 'Brunstad'),
    entry('Odwiedziny z Horten', '2026-11-21', '2026-11-22', 'Ustroń'),
    entry('Wynajem zboru', '2026-11-21', '2026-11-22', 'Ustroń'),
    entry('Ferie zimowe', '2027-01-18', '2027-01-22', 'Ustroń'),
    entry('Zima bez końca', '2027-01-01', '2027-01-20', 'Ustroń'),
    entry('Rezerwacja zboru - weekend dla sióstr', '2026-10-16', '2026-10-18', 'Ustroń'),
    entry('Fest', '2026-12-19', '2026-12-19', 'Wrocław'),
  ), ['BUK Obóz noworoczny @ Brunstad', 'Odwiedziny z Horten @ Ustroń'])
})

test('wydarzenia: miejsce z tytułu jest ważniejsze niż kalendarz i nie powtarza się w nazwie', () => {
  assert.deepEqual(found(
    entry('Wycieczka młodzieżowa na Majorkę', '2026-09-10', '2026-09-14', 'Wrocław'),
    entry('Letnia konferencja w Ozerne w Ukrainie', '2026-06-12', '2026-06-14', 'Wrocław', 'Ustroń'),
    entry('Weekend świąteczny w Ustroniu', '2026-12-11', '2026-12-13', 'Wrocław'),
    entry('Kowalorencja', '2026-08-28', '2026-08-30', 'Wrocław', 'Ustroń'),
    entry('Weekend w zborze', '2026-08-28', '2026-08-30', 'Wrocław'),
  ), ['Wycieczka młodzieżowa @ Majorka', 'Letnia konferencja w Ozerne @ Ukraina', 'Weekend świąteczny @ Ustroń', 'Kowalorencja @ Wrocław, Ustroń', 'Weekend w zborze @ Wrocław'])
})

test('wydarzenia: wyjazd w nieznane miejsce nie obejmuje nabożeństw u siebie', () => {
  assert.deepEqual(found(entry('Konferencja zimowa w Ozorne', '2027-02-05', '2027-02-07', 'Ustroń', 'Wrocław')), ['Konferencja zimowa w Ozorne @ Majorka, Ukraina'])
})

test('wydarzenia: z tytułu nabożeństwa znika nazwa obozu, ale tylko tego, który trwa obok', () => {
  const events = churchEvents([entry('BUK Obóz noworoczny', '2026-12-28', '2027-01-01', 'Brunstad')], LOCATIONS, WITH_CALENDAR)
  const at = (title: string, date = '2026-12-30', place = 'Brunstad') => withoutEventName(title, { date, place }, events)
  assert.equal(at('Nabożeństwo młodzieżowe - Obóz noworoczny BUK'), 'Nabożeństwo młodzieżowe')
  assert.equal(at('Nabożeństwo młodzieżowe - Obóz noworoczny BUK', '2027-01-07'), 'Nabożeństwo młodzieżowe - Obóz noworoczny BUK')
  assert.equal(at('Gala - Obóz noworoczny BUK', '2026-12-31', 'Ustroń'), 'Gala - Obóz noworoczny BUK')
  assert.equal(at('Nabożeństwo - Kick off projektu biblijnego'), 'Nabożeństwo - Kick off projektu biblijnego')
})

// ── Aplikacja: nabożeństwa pod wydarzeniem ───────────────────────

const event = (key: string, starts_on: string, ends_on: string, ...location_ids: string[]) => ({ key, starts_on, ends_on, location_ids })
const service = (id: string, date: string, location_id = 'brunstad', start_time = '19:00:00') => ({ id, date, location_id, start_time })
const camp = event('camp', '2026-12-28', '2027-01-01', 'brunstad')

test('wydarzenia: należą nabożeństwa z tego miejsca i tych dni, a z dwóch wydarzeń wygrywa krótsze', () => {
  const day = event('day', '2026-12-30', '2026-12-31', 'brunstad')
  assert.equal(eventOf(service('a', '2026-12-28'), [camp, day])?.key, 'camp')
  assert.equal(eventOf(service('b', '2026-12-31'), [camp, day])?.key, 'day')
  assert.equal(eventOf(service('c', '2026-12-29', 'ustron'), [camp]), undefined)
  assert.equal(eventOf(service('d', '2027-01-02'), [camp]), undefined)
})

test('wydarzenia: jedno nabożeństwo to jeszcze nie grupa', () => {
  assert.deepEqual(gathering([camp], [service('a', '2026-12-28'), service('b', '2026-12-29', 'ustron')]), [])
  assert.deepEqual(gathering([camp], [service('a', '2026-12-28'), service('b', '2026-12-29')]), [camp])
})

test('wydarzenia: lista trzyma obóz w jednym kawałku, choć w środku jest inne miejsce', () => {
  const list = [service('po', '2027-01-03', 'ustron'), service('c', '2026-12-31'), service('obok', '2026-12-30', 'ustron'), service('b', '2026-12-29'), service('przed', '2026-12-20', 'ustron')]
  assert.deepEqual(byEvent(list, [camp]).map(b => [b.event?.key ?? null, b.items.map(s => s.id).join()]),
    [[null, 'po'], ['camp', 'c,b'], [null, 'obok'], [null, 'przed']])
})

test('wydarzenia: co już śpiewano na tym obozie, bez tego nabożeństwa i bez innych miejsc', () => {
  const here = service('dzis', '2026-12-30'), all = [here, service('wt', '2026-12-29'), service('pn', '2026-12-28'), service('obok', '2026-12-29', 'ustron')]
  const sung = [['wt', 'x'], ['pn', 'x'], ['pn', 'x'], ['dzis', 'y'], ['obok', 'z']].map(([service_id, song_id]) => ({ service_id, song_id }))
  assert.deepEqual([...sungAtEvent(here, camp, all, sung)], [['x', ['2026-12-28', '2026-12-29']]])
})

test('nazwa: własna przed kategorią, a kategoria obok tylko, gdy mówi coś nowego', () => {
  const s = (title: string | null, name: string) => ({ title, category: { name } })
  assert.equal(nameOf(s(null, 'BUK')), 'BUK')
  assert.equal(nameOf(s('Wieczór tematyczny', 'BUK')), 'Wieczór tematyczny')
  assert.equal(kindOf(s('Wieczór tematyczny', 'BUK')), 'BUK')
  assert.equal(kindOf(s('Nabożeństwo młodzieżowe', 'Młodzieżowe')), null)
  assert.equal(kindOf(s('Uroczyste nabożeństwo', 'Uroczystość')), null)
  assert.equal(kindOf(s(null, 'BUK')), null)
})

test('daty: zakres w jednym miesiącu jest krótszy', () => {
  assert.equal(rangePL('2026-07-15', '2026-07-23'), '15–23 lipca')
  assert.equal(rangePL('2026-12-28', '2027-01-01'), '28 grudnia – 1 stycznia')
  assert.equal(rangePL('2026-12-04', '2026-12-06', 'short'), '4–6 gru')
})
