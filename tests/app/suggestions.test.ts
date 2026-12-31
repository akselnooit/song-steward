import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDays, quarter, suggest, type Meeting, type Recorded } from '../../server/suggestions.ts'
import { startsInPL } from '../../src/lib/dates.ts'
import { calendarStart, eventFor, minutesToStart, movedTo, openSuggestions, upcomingCards } from '../../src/lib/suggestions.ts'

// ── Serwer: co podpowiadać ───────────────────────────────────────

const TODAY = '2027-01-04'   // poniedziałek
const CATEGORIES = ['Ogólne', 'Środowe', 'Młodzieżowe', 'Braterskie', 'Uroczystość', 'BUK']
let next = 0
const meeting = (date: string, start: string, title: string, place = 'Wrocław'): Meeting => ({ key: `k${next++}`, place, date, start, title })
const recorded = (date: string, start: string, category: string, place = 'Wrocław'): Recorded => ({ date, start, place, category })
/** To samo spotkanie co tydzień, licząc wstecz od podanego dnia. */
const weekly = (last: string, times: number, start: string, title: string) =>
  Array.from({ length: times }, (_, i) => meeting(addDays(last, -7 * i), start, title))
const offered = (meetings: Meeting[], history: Recorded[] = [], accepted: string[] = []) =>
  suggest(meetings, history, CATEGORIES, new Set(accepted), TODAY).map(s => `${s.date} ${s.start} ${s.place} ${s.category}`)

test('propozycje: nabożeństwo zawsze, próby i wynajem nigdy', () => {
  assert.deepEqual(offered([
    meeting('2027-01-10', '11:00', 'Nabożeństwo ogólne', 'Ustroń'),
    meeting('2027-01-11', '19:00', 'Åpningsmøte', 'Brunstad'),
    meeting('2027-01-12', '18:00', 'Próba przed nabożeństwem'),
    meeting('2027-01-13', '08:00', 'Wynajem zboru'),
    meeting('2027-01-13', '21:30', 'Trening hokeja'),
  ]), ['2027-01-10 11:00 Ustroń Ogólne', '2027-01-11 19:00 Brunstad Ogólne'])
})

test('propozycje: nabożeństwo także tam, gdzie nikt go dotąd nie zapisywał', () => {
  const past = weekly('2027-01-03', 10, '11:00', 'Nabożeństwo')
  assert.equal(offered([...past, meeting('2027-01-10', '11:00', 'Nabożeństwo')]).length, 1)
})

test('propozycje: o pozostałych spotkaniach decyduje to, czy zespół je zapisuje', () => {
  const brothers = weekly('2026-12-29', 6, '20:00', 'Spotkanie dla braci')
  const coming = meeting('2027-01-05', '20:00', 'Spotkanie dla braci')
  assert.deepEqual(offered([...brothers, coming]), [])
  const history = brothers.slice(0, 2).map(m => recorded(m.date, m.start, 'Braterskie'))
  assert.deepEqual(offered([...brothers, coming], history), ['2027-01-05 20:00 Wrocław Braterskie'])
})

test('propozycje: ten sam tytuł w środę i w niedzielę ma inną kategorię', () => {
  const wednesdays = weekly('2026-12-30', 3, '20:00', 'Nabożeństwo'), sundays = weekly('2027-01-03', 5, '11:00', 'Nabożeństwo')
  const history = [...wednesdays.map(m => recorded(m.date, m.start, 'Środowe')), ...sundays.map(m => recorded(m.date, m.start, 'Ogólne'))]
  assert.deepEqual(offered([...wednesdays, ...sundays, meeting('2027-01-06', '20:00', 'Nabożeństwo'), meeting('2027-01-10', '11:00', 'Nabożeństwo')], history),
    ['2027-01-06 20:00 Wrocław Środowe', '2027-01-10 11:00 Wrocław Ogólne'])
})

test('propozycje: kategoria ze słów w tytule, a gdy takiej nie ma w aplikacji, pusta', () => {
  assert.deepEqual(offered([meeting('2027-01-08', '20:00', 'Nabożeństwo młodzieżowe'), meeting('2027-01-09', '19:00', 'Fest z młodzieżą')]),
    ['2027-01-08 20:00 Wrocław Młodzieżowe', '2027-01-09 19:00 Wrocław Uroczystość'])
  assert.equal(suggest([meeting('2027-01-08', '20:00', 'Nabożeństwo')], [], [], new Set(), TODAY)[0].category, null)
})

test('propozycje: tylko najbliższy miesiąc, a przyjęte zostają, żeby zauważyć zmianę', () => {
  const far = meeting('2027-02-20', '11:00', 'Nabożeństwo'), renamed = meeting('2027-01-09', '10:00', 'Spacer')
  assert.deepEqual(offered([meeting('2027-01-03', '11:00', 'Nabożeństwo'), far, renamed]), [])
  assert.equal(offered([far, renamed], [], [far.key, renamed.key]).length, 2)
})

test('propozycje: dwa wpisy o tej samej porze w jednym miejscu to jedno nabożeństwo', () => {
  assert.equal(offered([meeting('2027-01-10', '11:00', 'Nabożeństwo'), meeting('2027-01-10', '11:00', 'Nabożeństwo z chrztem')]).length, 1)
})

test('godzina z kalendarza schodzi do pełnego kwadransa', () => {
  assert.deepEqual(['19:00', '19:50', '09:14'].map(quarter), ['19:00', '19:45', '09:00'])
})

// ── Telefon: co z tego widać ─────────────────────────────────────

const event = (key: string, date: string, start_time: string, location_id = 'u') => ({ key, date, start_time, location_id })
const service = (id: string, date: string, start_time: string, location_id = 'u', calendar_key: string | null = null, calendar_start: string | null = null) =>
  ({ id, date, start_time, location_id, calendar_key, calendar_start })
const keys = (list: { key: string }[]) => list.map(s => s.key)
const events = [event('u-10', '2027-01-10', '11:00:00'), event('w-10', '2027-01-10', '11:00:00', 'w'), event('u-07', '2027-01-07', '19:00:00')]

test('z lokalizacją widać propozycje tylko z niej, bez lokalizacji ze wszystkich', () => {
  assert.deepEqual(keys(openSuggestions(events, [], { today: TODAY, locationId: 'u' })), ['u-07', 'u-10'])
  assert.deepEqual(keys(openSuggestions(events, [], { today: TODAY, locationId: 'w' })), ['w-10'])
  assert.deepEqual(keys(openSuggestions(events, [], { today: TODAY })), ['u-07', 'u-10', 'w-10'])
})

test('nabożeństwo dodane ręcznie zasłania propozycję z tego miejsca i dnia, do godziny różnicy', () => {
  const left = (...services: ReturnType<typeof service>[]) => keys(openSuggestions(events, services, { today: TODAY }))
  assert.deepEqual(left(service('a', '2027-01-10', '12:00:00')), ['u-07', 'w-10'])
  assert.deepEqual(left(service('a', '2027-01-10', '12:15:00')), ['u-07', 'u-10', 'w-10'])
  // Jedno nabożeństwo zasłania tylko jedno wydarzenie, to bliższe.
  const twoClose = [event('18', '2027-01-08', '18:00:00'), event('19', '2027-01-08', '19:00:00')]
  assert.deepEqual(keys(openSuggestions(twoClose, [service('a', '2027-01-08', '18:45:00')], { today: TODAY })), ['18'])
})

test('przyjęta propozycja nie wraca, nawet gdy zbór przeniesie ją na inny dzień', () => {
  const accepted = service('a', '2027-01-09', '11:00:00', 'u', 'u-10', '2027-01-09T11:00:00')
  assert.deepEqual(keys(openSuggestions(events, [accepted], { today: TODAY })), ['u-07', 'w-10'])
  assert.equal(movedTo(accepted, events)?.key, 'u-10')
})

test('o zmianę godziny pytamy tylko wtedy, gdy zmienił ją kalendarz', () => {
  const accepted = (time: string, seen: string) => service('a', '2027-01-10', time, 'u', 'u-10', seen)
  assert.equal(movedTo(accepted('10:30:00', '2027-01-10T11:00:00'), events), undefined, 'ktoś świadomie wpisał inną godzinę')
  assert.equal(movedTo(accepted('10:00:00', '2027-01-10T10:00:00'), events)?.start_time, '11:00:00')
  assert.equal(movedTo(accepted('11:00:00', '2027-01-10T10:00:00'), events), undefined, 'już poprawione')
  assert.equal(movedTo(service('a', '2027-01-10', '10:00:00'), events), undefined, 'dodane bez kalendarza')
  assert.equal(calendarStart({ date: '2027-01-10', start_time: '9:15' }), '2027-01-10T09:15:00')
})

test('nowe nabożeństwo łączy się z wybraną propozycją albo z pasującą do pól', () => {
  const fields = { date: '2027-01-10', start_time: '14:00', location_id: 'u' }
  assert.equal(eventFor(fields, events, events[0])?.key, 'u-10', 'zmieniona sama godzina')
  assert.equal(eventFor(fields, events), undefined)
  assert.equal(eventFor({ ...fields, start_time: '11:30' }, events)?.key, 'u-10')
  assert.equal(eventFor({ ...fields, date: '2027-01-07', start_time: '19:00' }, events, events[0])?.key, 'u-07')
})

test('pulpit: tydzień naprzód według terminu, a trwające właśnie spotkanie na początku', () => {
  const show = (services: ReturnType<typeof service>[], time: string, open = events) =>
    upcomingCards(services, open, { date: '2027-01-07', time }).map(c => c.kind === 'service' ? c.service.id : c.suggestion.key)
  const morning = service('rano', '2027-01-07', '09:00:00')
  assert.deepEqual(show([morning], '11:59'), ['rano', 'u-07', 'u-10', 'w-10'])
  assert.deepEqual(show([morning], '18:10'), ['u-07', 'u-10', 'w-10'], 'poranne jest już odbyte')
  const afternoon = service('po-poludniu', '2027-01-07', '15:30:00')
  assert.deepEqual(show([afternoon], '18:10'), ['u-07', 'po-poludniu', 'u-10', 'w-10'])
  assert.deepEqual(show([morning, service('obok', '2027-01-07', '19:00:00', 'w')], '18:10'), ['obok', 'u-07', 'u-10', 'w-10'])
  const far = [event('daleko', '2027-01-30', '11:00:00'), event('dalej', '2027-01-31', '11:00:00')]
  assert.deepEqual(show([], '12:00', far), ['daleko'])
  assert.deepEqual(show([morning], '11:00', far), ['rano'])
})

test('pora spotkania po polsku', () => {
  const at = (time: string) => minutesToStart({ date: '2027-01-07', start_time: '19:00:00' }, { date: '2027-01-07', time })
  assert.deepEqual([at('17:59'), at('18:00'), at('21:00'), at('21:01')], [null, 60, -120, null])
  assert.deepEqual([40, 0, -10, 60, -90].map(startsInPL),
    ['zaczyna się za 40 min', 'zaczyna się teraz', 'zaczęło się 10 min temu', 'zaczyna się za 1 godz.', 'zaczęło się 1 godz. 30 min temu'])
})
