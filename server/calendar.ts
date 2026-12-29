import crypto from 'node:crypto'
import { z } from 'zod'
import { config } from './config.ts'
import { hashOf, transaction } from './db.ts'
import { quarter, suggest, type Meeting } from './suggestions.ts'

/**
 * Klucz dla nadawcy kalendarza (Aurora na tym samym serwerze). Wynika z JWT_SECRET, więc nie ma
 * drugiego sekretu do pilnowania. Wypisuje go `node server/calendar-key.ts`.
 */
export const calendarKey = () => hashOf(`song-steward-calendar:${config.jwtSecret}`)

export function isFromCalendar(authorization: string | undefined): boolean {
  const given = Buffer.from(hashOf(authorization ?? ''))
  return crypto.timingSafeEqual(given, Buffer.from(hashOf(`Bearer ${calendarKey()}`)))
}

/** Spotkania z ostatnich miesięcy i nadchodzące. Minione służą tylko do uczenia się i nie są zapisywane. */
export const calendarInput = z.object({
  meetings: z.array(z.object({
    key: z.string().min(1).max(200),
    place: z.string().min(1).max(100),
    date: z.iso.date(),
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    title: z.string().trim().min(1).max(300),
  })).max(5000),
})

const todayInPoland = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' })

/** Podmienia wszystkie propozycje na te z nowej przesyłki. Miejsce spoza listy lokalizacji pomija. */
export async function receiveCalendar(sent: Meeting[]): Promise<{ suggested: number; unknownPlaces: string[] }> {
  return transaction(async tx => {
    const ids = async (table: 'locations' | 'service_categories') => {
      const { rows } = await tx.query(`SELECT name, id FROM public.${table}`)
      return new Map<string, string>(rows.map(r => [r.name, r.id]))
    }
    const locations = await ids('locations')
    const categories = await ids('service_categories')
    const meetings = sent.filter(m => locations.has(m.place)).map(m => ({ ...m, start: quarter(m.start) }))
    const since = meetings.reduce((first, m) => m.date < first ? m.date : first, todayInPoland())

    const { rows: history } = await tx.query(
      `SELECT to_char(s.date, 'YYYY-MM-DD') AS date, to_char(s.start_time, 'HH24:MI') AS start,
              l.name AS place, c.name AS category
         FROM public.services s
         JOIN public.locations l ON l.id = s.location_id
         JOIN public.service_categories c ON c.id = s.category_id
        WHERE s.date >= $1`, [since])
    const { rows: linked } = await tx.query('SELECT calendar_key FROM public.services WHERE calendar_key IS NOT NULL')

    const suggestions = suggest(meetings, history, [...categories.keys()], new Set(linked.map(r => r.calendar_key)), todayInPoland())
    await tx.query('DELETE FROM public.service_suggestions')
    await tx.query(
      `INSERT INTO public.service_suggestions (key, location_id, category_id, date, start_time, title)
       SELECT * FROM jsonb_to_recordset($1::jsonb) AS s(key TEXT, location_id UUID, category_id UUID, date DATE, start_time TIME, title TEXT)
       ON CONFLICT (key) DO NOTHING`,
      [JSON.stringify(suggestions.map(s => ({
        key: s.key, location_id: locations.get(s.place), category_id: s.category && categories.get(s.category),
        date: s.date, start_time: s.start, title: s.title,
      })))])
    return { suggested: suggestions.length, unknownPlaces: [...new Set(sent.map(m => m.place))].filter(p => !locations.has(p)) }
  })
}
