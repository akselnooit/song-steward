import type { PoolClient } from 'pg'
import { fold, rankSongs, type SongLine } from '../src/lib/search.ts'
import { calendarStart, eventFor, openSuggestions } from '../src/lib/suggestions.ts'
import { pool } from './db.ts'
import { Refusal } from './errors.ts'
import type { Member } from './oauth.ts'

// Dane dla narzędzi MCP. Liczy baza, a nazwy (prowadzący, miejsca, tagi, pieśni) przyjmujemy
// tak, jak się je mówi, i dopiero tutaj zamieniamy na identyfikatory.

type Db = Pick<PoolClient, 'query'>

/**
 * Praca z prawami zwykłego zalogowanego użytkownika: narzędzie nie sięgnie do schematu `auth`,
 * a przy samym odczycie baza odrzuci każdą próbę zapisu.
 */
export async function asMember<T>(mode: 'READ ONLY' | 'READ WRITE', work: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query(`BEGIN ${mode}`)
    await client.query(`SET LOCAL ROLE authenticated; SET LOCAL statement_timeout = '10s'`)
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

/** Zbiera wartości do zapytania, żeby żadna nie trafiła do SQL-a jako tekst. */
class Values {
  list: unknown[] = []
  add(value: unknown): string {
    this.list.push(value)
    return `$${this.list.length}`
  }
}

// Baza działa w UTC, a „dziś” ma znaczyć dziś w zborze.
const NOW = `(now() AT TIME ZONE 'Europe/Warsaw')`
const TODAY = `${NOW}::date`
const SONG = `c.short_name || ' ' || s.number`
const KEY = `s.original_key || CASE WHEN s.minor THEN '-moll' ELSE '-dur' END`
const TAGS = `ARRAY(SELECT g.name FROM song_tags st JOIN tags g ON g.id = st.tag_id WHERE st.song_id = s.id AND NOT st.pending_removal ORDER BY g.name)`
const DATE = `to_char(v.date, 'YYYY-MM-DD')`
const TIME = `to_char(v.start_time, 'HH24:MI')`
// Obóz albo konferencja, w której mieści się nabożeństwo, dobierana jak w aplikacji (`eventOf`): z dwóch naraz krótsza.
const EVENT = `LEFT JOIN LATERAL (
    SELECT e.name || ' (' || e.starts_on || ')' AS name FROM events e
     WHERE v.date BETWEEN e.starts_on AND e.ends_on AND v.location_id = ANY(e.location_ids) ORDER BY e.ends_on - e.starts_on, e.key LIMIT 1
  ) ev ON true`

// ── Nazwy ────────────────────────────────────────────────────────

const quoted = (names: string[]) => names.map(n => `„${n}”`).join(', ')
const simple = (text: string) => fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Najpierw dokładna nazwa, potem początek słowa. Gdy pasuje kilka, pytamy zamiast zgadywać. */
export function pick<T extends { name: string }>(what: string, options: T[], given: string): T {
  const wanted = simple(given)
  const exact = options.filter(o => simple(o.name) === wanted)
  const found = exact.length ? exact : options.filter(o => wanted && ` ${simple(o.name)}`.includes(` ${wanted}`))
  if (found.length === 1) return found[0]
  if (found.length) throw new Refusal(400, `${what} „${given}” pasuje do kilku: ${quoted(found.map(o => o.name))}. Podaj pełną nazwę.`)
  throw new Refusal(400, `${what} „${given}” nie istnieje. Do wyboru: ${quoted(options.map(o => o.name))}.`)
}

type Named = { id: string; name: string }
const names = async (db: Db, table: 'worship_leaders' | 'locations' | 'service_categories' | 'tags' | 'collections') =>
  (await db.query(`SELECT id, ${table === 'collections' ? 'short_name' : 'name'} AS name FROM ${table} ORDER BY 2`)).rows as Named[]

/** „ja” to prowadzący połączony z kontem pytającego. */
async function leaderId(db: Db, member: Member, given: string): Promise<string> {
  if (!['ja', 'me', 'moje', 'mnie'].includes(simple(given))) return pick('Prowadzący', await names(db, 'worship_leaders'), given).id
  if (!member.leader) throw new Refusal(400, `Konto ${member.name} nie jest połączone z żadnym prowadzącym. Podaj imię prowadzącego.`)
  return member.leader.id
}

const isNobody = (given: string) => ['brak', 'nikt', 'none', 'bez prowadzacego'].includes(simple(given))

// ── Zakres ───────────────────────────────────────────────────────

/** Które nabożeństwa się liczą. */
export interface Scope { from?: string; to?: string; leader?: string; place?: string; service_type?: string; event?: string }
/** Które pieśni się liczą. */
export interface SongScope { collection?: string; key?: string; tags?: string[]; without_tags?: string[] }

/** Warunki na `services v`. */
async function serviceRules(db: Db, member: Member, values: Values, scope: Scope): Promise<string[]> {
  const rules = ['true']
  if (scope.from) rules.push(`v.date >= ${values.add(scope.from)}`)
  if (scope.to) rules.push(`v.date <= ${values.add(scope.to)}`)
  if (scope.leader) {
    rules.push(isNobody(scope.leader) ? 'v.worship_leader_id IS NULL' : `v.worship_leader_id = ${values.add(await leaderId(db, member, scope.leader))}`)
  }
  if (scope.place) rules.push(`v.location_id = ${values.add(pick('Miejsce', await names(db, 'locations'), scope.place).id)}`)
  if (scope.service_type) rules.push(`v.category_id = ${values.add(pick('Rodzaj nabożeństwa', await names(db, 'service_categories'), scope.service_type).id)}`)
  if (scope.event) {
    const { rows } = await db.query(`SELECT name || ' (' || starts_on || ')' AS name, starts_on::text AS first, ends_on::text AS last, location_ids FROM events ORDER BY starts_on DESC`)
    const { first, last, location_ids } = pick('Wydarzenie', rows as { name: string; first: string; last: string; location_ids: string[] }[], scope.event)
    rules.push(`v.date BETWEEN ${values.add(first)} AND ${values.add(last)} AND v.location_id = ANY(${values.add(location_ids)}::uuid[])`)
  }
  return rules
}

/** Warunki na `songs s`. */
async function songRules(db: Db, values: Values, scope: SongScope): Promise<string[]> {
  const rules = ['true']
  if (scope.collection) rules.push(`s.collection_id = ${values.add(pick('Zbiór', await names(db, 'collections'), scope.collection).id)}`)
  if (scope.key) {
    const [, tone, mode] = /^([a-h](?:is|es|s|#|b)?)\s*-?\s*(dur|moll|major|minor|m)?$/i.exec(scope.key.trim()) ?? []
    if (!tone) throw new Refusal(400, `Nie rozumiem tonacji „${scope.key}”. Podaj ją tak: G, G-dur albo E-moll.`)
    rules.push(`lower(s.original_key) = lower(${values.add(tone)})`)
    if (mode) rules.push(`COALESCE(s.minor, false) = ${values.add(['moll', 'minor', 'm'].includes(mode.toLowerCase()))}`)
  }
  const tags = scope.tags?.length || scope.without_tags?.length ? await names(db, 'tags') : []
  const tagged = (name: string) =>
    `EXISTS (SELECT 1 FROM song_tags st WHERE st.song_id = s.id AND NOT st.pending_removal AND st.tag_id = ${values.add(pick('Tag', tags, name).id)})`
  for (const name of scope.tags ?? []) rules.push(tagged(name))
  for (const name of scope.without_tags ?? []) rules.push(`NOT ${tagged(name)}`)
  return rules
}

// ── Pieśni ───────────────────────────────────────────────────────

interface Known { id: string; number: number; title: string; author: string | null; collection: { short_name: string }; lines: SongLine[] }
const refOf = (s: Known) => `${s.collection.short_name} ${s.number}`

async function rank(db: Db, text: string): Promise<Known[]> {
  const { rows } = await db.query(
    `SELECT s.id, s.number, s.title, s.author, json_build_object('short_name', c.short_name) AS collection,
            COALESCE((SELECT json_agg(json_build_object('part', l.part, 'language', l.language, 'text', l.text)) FROM song_lines l WHERE l.song_id = s.id), '[]') AS lines
       FROM songs s JOIN collections c ON c.id = s.collection_id`)
  return rankSongs(rows as Known[], text, (a, b) => a.collection.short_name.localeCompare(b.collection.short_name) || a.number - b.number)
}

/** Dokładnie jedna pieśń: numer ze zbiorem, cały tytuł albo jedyne trafienie. Inaczej lista do wyboru. */
export async function oneSong(db: Db, given: string): Promise<{ id: string; ref: string; title: string }> {
  const found = await rank(db, given)
  const wanted = simple(given)
  const exact = found.filter(s => simple(refOf(s)) === wanted || simple(s.title) === wanted)
  const song = exact.length === 1 ? exact[0] : found.length === 1 ? found[0] : null
  if (song) return { id: song.id, ref: refOf(song), title: song.title }
  if (!found.length) throw new Refusal(400, `Nie ma pieśni „${given}”. Poszukaj jej inaczej narzędziem search_songs.`)
  const shown = (exact.length ? exact : found).slice(0, 8)
  throw new Refusal(400, `„${given}” pasuje do kilku pieśni: ${shown.map(s => `${refOf(s)} ${s.title}`).join('; ')}${found.length > 8 ? ' i innych' : ''}. Podaj zbiór i numer.`)
}

export interface SongSearch extends Scope, SongScope {
  text?: string; author?: string; not_led_by?: string
  min_times?: number; max_times?: number; not_sung_since?: string
  sort?: 'best_match' | 'most_sung' | 'longest_ago' | 'number'; limit: number; offset: number
}

export async function searchSongs(db: Db, member: Member, search: SongSearch) {
  const values = new Values()
  const services = await serviceRules(db, member, values, search)
  const rules = await songRules(db, values, search)
  const matching = search.text ? (await rank(db, search.text)).map(s => s.id) : null
  const order = matching && values.add(matching)
  if (order) rules.push(`s.id = ANY(${order}::uuid[])`)
  if (search.author) rules.push(`s.author ILIKE ${values.add(`%${search.author.replace(/[\\%_]/g, '\\$&')}%`)}`)
  if (search.min_times !== undefined) rules.push(`COALESCE(x.times, 0) >= ${values.add(search.min_times)}`)
  if (search.max_times !== undefined) rules.push(`COALESCE(x.times, 0) <= ${values.add(search.max_times)}`)
  if (search.not_sung_since) rules.push(`(x.last IS NULL OR x.last < ${values.add(search.not_sung_since)})`)
  if (search.not_led_by) {
    // Ten sam okres, miejsce i rodzaj nabożeństwa, tylko inny prowadzący.
    const others = await serviceRules(db, member, values, { ...search, leader: search.not_led_by })
    rules.push(`NOT EXISTS (SELECT 1 FROM service_songs ss JOIN services v ON v.id = ss.service_id
      WHERE ss.song_id = s.id AND ss.status = 'sung' AND ${others.join(' AND ')})`)
    // „Czego ja nie podaję” ma sens tylko wśród pieśni, które podaje ktoś inny.
    if (search.leader) rules.push('x.times > 0')
  }
  const sorts = {
    best_match: order ? `array_position(${order}::uuid[], s.id)` : 'c.short_name, s.number',
    most_sung: 'COALESCE(x.times, 0) DESC, x.last DESC NULLS LAST, c.short_name, s.number',
    longest_ago: 'x.last ASC NULLS FIRST, c.short_name, s.number',
    number: 'c.short_name, s.number',
  }
  const { rows } = await db.query(
    `WITH sung AS (
       SELECT ss.song_id, count(*)::int AS times, min(v.date) AS first, max(v.date) AS last
         FROM service_songs ss JOIN services v ON v.id = ss.service_id
        WHERE ss.status = 'sung' AND ${services.join(' AND ')} GROUP BY ss.song_id
     )
     SELECT ${SONG} AS song, s.title, s.author, ${KEY} AS key, ${TAGS} AS tags, COALESCE(x.times, 0) AS times_sung,
            to_char(x.first, 'YYYY-MM-DD') AS first_sung, to_char(x.last, 'YYYY-MM-DD') AS last_sung, count(*) OVER ()::int AS total
       FROM songs s JOIN collections c ON c.id = s.collection_id LEFT JOIN sung x ON x.song_id = s.id
      WHERE ${rules.join(' AND ')}
      ORDER BY ${sorts[search.sort ?? (search.text ? 'best_match' : 'most_sung')]}
      LIMIT ${values.add(search.limit)} OFFSET ${values.add(search.offset)}`, values.list)
  return page(rows, 'songs')
}

/** Wyjmuje z wierszy wspólną liczbę wszystkich trafień. */
function page<K extends string>(rows: { total?: number }[], name: K) {
  const total = rows[0]?.total ?? 0
  for (const row of rows) delete row.total
  return { total, [name]: rows } as { total: number } & Record<K, Record<string, unknown>[]>
}

export async function songDetails(db: Db, given: string) {
  const { id } = await oneSong(db, given)
  const { rows: [song] } = await db.query(
    `SELECT ${SONG} AS song, c.name AS collection, s.title, s.author, ${KEY} AS key, ${TAGS} AS tags
       FROM songs s JOIN collections c ON c.id = s.collection_id WHERE s.id = $1`, [id])
  const { rows: history } = await db.query(
    `SELECT ${DATE} AS date, ${TIME} AS time, p.name AS place, t.name AS service_type, v.title AS service_name, l.name AS leader, ss.status
       FROM service_songs ss JOIN services v ON v.id = ss.service_id JOIN locations p ON p.id = v.location_id
       JOIN service_categories t ON t.id = v.category_id LEFT JOIN worship_leaders l ON l.id = v.worship_leader_id
      WHERE ss.song_id = $1 ORDER BY v.date DESC, v.start_time DESC`, [id])
  return { ...song, times_sung: history.filter(h => h.status === 'sung').length, history }
}

// ── Statystyki ───────────────────────────────────────────────────

// Miejsce pieśni w nabożeństwie liczone jak w aplikacji: bez numeru = na początku.
const PERFORMANCES = `
  (SELECT q.*, row_number() OVER (PARTITION BY q.service_id, q.status ORDER BY q.song_order NULLS FIRST, q.added_at)::int AS position FROM service_songs q) ss
  JOIN services v ON v.id = ss.service_id JOIN locations p ON p.id = v.location_id JOIN service_categories t ON t.id = v.category_id
  LEFT JOIN worship_leaders l ON l.id = v.worship_leader_id ${EVENT}
  JOIN songs s ON s.id = ss.song_id JOIN collections c ON c.id = s.collection_id`

const GROUPS = {
  leader: `COALESCE(l.name, 'bez prowadzącego')`,
  place: 'p.name',
  service_type: 't.name',
  event: `COALESCE(ev.name, 'poza wydarzeniami')`,
  year: `to_char(v.date, 'YYYY')`,
  quarter: `to_char(v.date, 'YYYY-"Q"Q')`,
  month: `to_char(v.date, 'YYYY-MM')`,
  week: `to_char(v.date, 'IYYY-"W"IW')`,
  weekday: `(ARRAY['1 poniedziałek','2 wtorek','3 środa','4 czwartek','5 piątek','6 sobota','7 niedziela'])[EXTRACT(ISODOW FROM v.date)::int]`,
  service: `${DATE} || ' ' || ${TIME} || ' ' || p.name`,
  position: 'ss.position',
  song: `${SONG} || ' ' || s.title`,
  collection: 'c.name',
  author: `COALESCE(s.author, 'nieznany')`,
  key: KEY,
  tag: `COALESCE(g.name, 'bez tagów')`,
  tag_category: `COALESCE(gc.name, 'bez tagów')`,
}
export type Group = keyof typeof GROUPS
export const groups = Object.keys(GROUPS) as [Group, ...Group[]]
const IN_ORDER: Group[] = ['year', 'quarter', 'month', 'week', 'weekday', 'service', 'position']

export interface Statistics extends Scope, SongScope { group_by: Group[]; sort?: 'most_sung' | 'group'; limit: number; offset: number }

export async function statistics(db: Db, member: Member, asked: Statistics) {
  const values = new Values()
  const rules = [`ss.status = 'sung'`, ...await serviceRules(db, member, values, asked), ...await songRules(db, values, asked)]
  const by = [...new Set(asked.group_by)]
  const tagged = by.some(g => g === 'tag' || g === 'tag_category')
  const inOrder = asked.sort ? asked.sort === 'group' : IN_ORDER.includes(by[0])
  const place = by.map((_, i) => i + 1).join(', ')
  // Jedna pieśń ma wiele tagów, więc przy podziale na tagi wiersze się mnożą. Stąd wszędzie DISTINCT.
  const { rows } = await db.query(
    `SELECT ${by.map(g => `${GROUPS[g]} AS ${g}`).join(', ')}${by.length ? ',' : ''}
            count(DISTINCT ss.id)::int AS songs_sung, count(DISTINCT s.id)::int AS different_songs, count(DISTINCT v.id)::int AS services,
            round(count(DISTINCT ss.id)::numeric / NULLIF(count(DISTINCT v.id), 0), 1)::float AS songs_per_service,
            to_char(min(v.date), 'YYYY-MM-DD') AS first_date, to_char(max(v.date), 'YYYY-MM-DD') AS last_date, count(*) OVER ()::int AS total
       FROM ${PERFORMANCES}
       ${tagged ? 'LEFT JOIN song_tags st ON st.song_id = s.id AND NOT st.pending_removal LEFT JOIN tags g ON g.id = st.tag_id LEFT JOIN tag_categories gc ON gc.id = g.category_id' : ''}
      WHERE ${rules.join(' AND ')}
      ${by.length ? `GROUP BY ${place} ORDER BY ${inOrder ? place : `songs_sung DESC, ${place}`}` : ''}
      LIMIT ${values.add(asked.limit)} OFFSET ${values.add(asked.offset)}`, values.list)
  return page(rows, 'rows')
}

export interface Export extends Scope, SongScope { status: 'sung' | 'planned' | 'all'; with_tags?: boolean; limit: number; offset: number }

/** Surowe wiersze jako tablice, bo nazwy pól przy każdym z tysiąca wierszy zajęłyby więcej niż dane. */
export async function exportRows(db: Db, member: Member, asked: Export) {
  const values = new Values()
  const rules = [...await serviceRules(db, member, values, asked), ...await songRules(db, values, asked)]
  if (asked.status !== 'all') rules.push(`ss.status = ${values.add(asked.status)}`)
  const { rows } = await db.query(
    `SELECT ${DATE} AS date, ${TIME} AS time, p.name AS place, t.name AS service_type, v.title AS service_name, ev.name AS event, l.name AS leader, ss.status, ss.position,
            ${SONG} AS song, s.title, s.author, ${KEY} AS key${asked.with_tags ? `, ${TAGS} AS tags` : ''}, count(*) OVER ()::int AS total
       FROM ${PERFORMANCES} WHERE ${rules.join(' AND ')}
      ORDER BY v.date, v.start_time, p.name, ss.status DESC, ss.position LIMIT ${values.add(asked.limit)} OFFSET ${values.add(asked.offset)}`, values.list)
  const { total, rows: list } = page(rows, 'rows')
  return { total, columns: Object.keys(list[0] ?? {}), rows: list.map(row => Object.values(row)) }
}

// ── Nabożeństwa ──────────────────────────────────────────────────

const SERVICE = `
  SELECT v.id, ${DATE} AS date, ${TIME} AS time, p.name AS place, t.name AS service_type, v.title AS name, ev.name AS event, l.name AS leader,
         v.date >= ${TODAY} AS upcoming, v.worship_leader_id,
         COALESCE((SELECT json_agg(json_build_object('song', ${SONG}, 'title', s.title, 'status', ss.status)
                                   ORDER BY ss.status DESC, ss.song_order NULLS FIRST, ss.added_at)
                     FROM service_songs ss JOIN songs s ON s.id = ss.song_id JOIN collections c ON c.id = s.collection_id WHERE ss.service_id = v.id), '[]') AS songs
    FROM services v JOIN locations p ON p.id = v.location_id JOIN service_categories t ON t.id = v.category_id
    LEFT JOIN worship_leaders l ON l.id = v.worship_leader_id ${EVENT}`

interface Service {
  id: string; date: string; time: string; place: string; service_type: string; name: string | null; event: string | null; leader: string | null
  upcoming: boolean; worship_leader_id: string | null; songs: { song: string; title: string; status: 'planned' | 'sung' }[]
}
const shown = ({ worship_leader_id: _, ...service }: Service) => service

/** Spotkanie z kalendarza zboru, którego nikt jeszcze nie założył jako nabożeństwa. */
interface Offer { key: string; date: string; start_time: string; title: string; location_id: string; category_id: string | null; place: string; service_type: string | null }

async function openOffers(db: Db): Promise<Offer[]> {
  const { rows: offers } = await db.query(
    `SELECT v.key, ${DATE} AS date, ${TIME} AS start_time, v.title, v.location_id, v.category_id, p.name AS place, t.name AS service_type
       FROM service_suggestions v JOIN locations p ON p.id = v.location_id LEFT JOIN service_categories t ON t.id = v.category_id`)
  const { rows: services } = await db.query(
    `SELECT v.id, ${DATE} AS date, ${TIME} AS start_time, v.location_id, v.calendar_key, v.calendar_start::text AS calendar_start
       FROM services v WHERE v.date >= ${TODAY} OR v.calendar_key IS NOT NULL`)
  const { rows: [{ today }] } = await db.query(`SELECT ${TODAY}::text AS today`)
  return openSuggestions(offers as Offer[], services, { today })
}

const offered = (o: Offer) => ({ calendar_key: o.key, date: o.date, time: o.start_time, place: o.place, service_type: o.service_type, name: o.title })

export async function listServices(db: Db, member: Member, asked: Scope & { oldest_first?: boolean; limit: number; offset: number }) {
  const values = new Values()
  const rules = (await serviceRules(db, member, values, asked)).join(' AND ')
  const { rows: [{ total }] } = await db.query(`SELECT count(*)::int AS total FROM services v WHERE ${rules}`, values.list)
  const place = asked.place && pick('Miejsce', await names(db, 'locations'), asked.place).id
  // Propozycje nie mają prowadzącego ani wydarzenia, więc przy takim pytaniu nie mają czego szukać na liście.
  const offers = asked.leader || asked.event || asked.offset ? [] : (await openOffers(db)).filter(o =>
    (!place || o.location_id === place) && (!asked.from || o.date >= asked.from) && (!asked.to || o.date <= asked.to)
    && (!asked.service_type || simple(o.service_type ?? '').startsWith(simple(asked.service_type))))
  const way = asked.oldest_first ? 'ASC' : 'DESC'
  const { rows } = await db.query(`${SERVICE} WHERE ${rules} ORDER BY v.date ${way}, v.start_time ${way}
    LIMIT ${values.add(asked.limit)} OFFSET ${values.add(asked.offset)}`, values.list)
  return { total: total as number, services: (rows as Service[]).map(shown), not_created_yet: offers.map(offered) }
}

const labelOf = (s: Service) => `${s.date} ${s.time} ${s.place}, ${s.name ?? s.service_type}, ${s.leader ?? 'bez prowadzącego'}`

interface NewService { date: string; time: string; location_id: string; category_id: string; leader_id: string | null; name: string | null }

/** Zapisuje nabożeństwo i łączy je z kalendarzem tak samo jak aplikacja. Zajęty termin zwraca to, co już tam jest. */
async function insertService(db: Db, fields: NewService, picked?: Offer): Promise<{ created: boolean; service: Service }> {
  const slot = { date: fields.date, start_time: fields.time, location_id: fields.location_id }
  const event = eventFor(slot, picked ? [picked] : await openOffers(db), picked)
  const { rows: [created] } = await db.query(
    `INSERT INTO services (date, start_time, location_id, category_id, worship_leader_id, title, calendar_key, calendar_start)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (date, start_time, location_id) DO NOTHING RETURNING id`,
    [fields.date, fields.time, fields.location_id, fields.category_id, fields.leader_id, fields.name ?? event?.title ?? null,
      event?.key ?? null, event ? calendarStart(event) : null])
  const { rows: [service] } = await db.query(`${SERVICE} WHERE v.date = $1 AND v.start_time = $2 AND v.location_id = $3`, [fields.date, fields.time, fields.location_id])
  return { created: !!created, service: service as Service }
}

type Target = { service: Service } | { offer: Offer }
const startOf = (t: Target) => 'service' in t ? `${t.service.date} ${t.service.time}` : `${t.offer.date} ${t.offer.start_time}`
const placeOf = (t: Target) => 'service' in t ? t.service.place : t.offer.place
const describe = (t: Target) => 'service' in t ? `${labelOf(t.service)} (service_id ${t.service.id})`
  : `${startOf(t)} ${t.offer.place}, ${t.offer.title}, z kalendarza (calendar_key ${t.offer.key})`

/** Tam, gdzie ta osoba ostatnio najczęściej prowadzi. Zbory mają nabożeństwa w te same dni, a chodzi o jej własny. */
async function homePlace(db: Db, member: Member): Promise<string | null> {
  if (!member.leader) return null
  const { rows: [row] } = await db.query(
    `SELECT p.name FROM services v JOIN locations p ON p.id = v.location_id
      WHERE v.worship_leader_id = $1 AND v.date > ${TODAY} - 180 GROUP BY p.name ORDER BY count(*) DESC, max(v.date) DESC LIMIT 1`, [member.leader.id])
  return row?.name ?? null
}

/**
 * Nabożeństwo, na które planujemy: zapisane albo z kalendarza. Bez wskazania najbliższe we własnym
 * zborze. Gdy nie jest jasne które, nic nie zapisujemy i pytamy, bo plan jest wspólny i pomyłka
 * trafiłaby do cudzego zestawu.
 */
async function targetOf(db: Db, member: Member, asked: { service_id?: string; calendar_key?: string; date?: string; place?: string }): Promise<Target> {
  const values = new Values()
  const rules = [`v.date >= ${TODAY}`, ...await serviceRules(db, member, values, { from: asked.date, to: asked.date, place: asked.place })]
  const exact = asked.service_id || asked.calendar_key
  if (asked.service_id) rules.push(`v.id = ${values.add(asked.service_id)}`)
  // Po dwóch godzinach „najbliższe” to już następne.
  else if (!asked.date) rules.push(`v.date + v.start_time > ${NOW} - interval '2 hours'`)
  const { rows: services } = asked.calendar_key ? { rows: [] } : await db.query(`${SERVICE} WHERE ${rules.join(' AND ')}`, values.list)
  const place = asked.place && pick('Miejsce', await names(db, 'locations'), asked.place).id
  const { rows: [{ late }] } = await db.query(`SELECT to_char(${NOW} - interval '2 hours', 'YYYY-MM-DD HH24:MI') AS late`)
  const offers = asked.service_id ? [] : (await openOffers(db)).filter(offer => asked.calendar_key ? offer.key === asked.calendar_key
    : (asked.date ? offer.date === asked.date : startOf({ offer }) > late) && (!place || offer.location_id === place))
  const all: Target[] = [...(services as Service[]).map(service => ({ service })), ...offers.map(offer => ({ offer }))]
    .sort((a, b) => startOf(a).localeCompare(startOf(b)))

  if (!all.length) {
    throw new Refusal(404, exact || asked.date || asked.place
      ? 'Nie ma takiego nadchodzącego nabożeństwa. Sprawdź listę narzędziem list_services albo załóż nabożeństwo narzędziem create_service.'
      : 'Nie ma jeszcze żadnego nadchodzącego nabożeństwa. Zapytaj o datę, godzinę, miejsce i rodzaj, załóż je narzędziem create_service i spróbuj ponownie.')
  }
  if (all.length === 1 && (exact || asked.date)) return all[0]

  const isMine = (t: Target) => 'service' in t && !!member.leader && t.service.worship_leader_id === member.leader.id
  const home = asked.place ? null : await homePlace(db, member)
  const near = home ? all.filter(t => placeOf(t) === home || isMine(t)) : all
  const [first] = near
  const mine = near.find(isMine)
  const elsewhere = near.filter(t => first && placeOf(t) !== placeOf(first) && startOf(t).slice(0, 10) === startOf(first).slice(0, 10))
  const led = first && 'service' in first && first.service.worship_leader_id
  if (first && (first === mine || (!elsewhere.length && !(led && mine)))) return first
  const choice = first ? [...new Set([first, ...elsewhere, ...(mine ? [mine] : [])])] : all.slice(0, 4)
  throw new Refusal(409, `Nie wiadomo, o które nabożeństwo chodzi. Zapytaj i podaj service_id albo calendar_key: ${choice.map(describe).join('; ')}.`)
}

export async function planSong(db: Db, member: Member, asked: { song: string; service_id?: string; calendar_key?: string; date?: string; place?: string }) {
  const song = await oneSong(db, asked.song)
  const target = await targetOf(db, member, asked)
  let created = false
  let service: Service
  if ('service' in target) service = target.service
  else {
    const { offer } = target
    if (!offer.category_id) {
      throw new Refusal(409, `Kalendarz nie mówi, jaki to rodzaj nabożeństwa: ${offer.date} ${offer.start_time} ${offer.place}, ${offer.title}. Zapytaj o rodzaj i załóż je narzędziem create_service.`)
    }
    ({ created, service } = await insertService(db, {
      date: offer.date, time: offer.start_time, location_id: offer.location_id, category_id: offer.category_id,
      leader_id: member.leader?.id ?? null, name: offer.title,
    }, offer))
  }
  // Dwa równoczesne dopisania ustawiają się w kolejce, więc nie dostaną tego samego miejsca.
  await db.query('SELECT 1 FROM services WHERE id = $1 FOR UPDATE', [service.id])
  const { rows: [already] } = await db.query(
    `SELECT status FROM service_songs WHERE service_id = $1 AND song_id = $2 ORDER BY status LIMIT 1`, [service.id, song.id])
  if (!already) {
    await db.query(
      `INSERT INTO service_songs (service_id, song_id, status, song_order)
       SELECT $1, $2, 'planned', COALESCE(max(song_order), -1) + 1 FROM service_songs WHERE service_id = $1 AND status = 'planned'`, [service.id, song.id])
  }
  const { rows: [now] } = await db.query(`${SERVICE} WHERE v.id = $1`, [service.id])
  return {
    added: !already, already: (already?.status ?? null) as 'planned' | 'sung' | null, song: `${song.ref} ${song.title}`,
    service_created_from_calendar: created, service: shown(now as Service), where: labelOf(service),
  }
}

export async function createService(db: Db, member: Member, asked: { date: string; time: string; place: string; service_type: string; leader?: string; name?: string }) {
  const place = pick('Miejsce', await names(db, 'locations'), asked.place)
  const type = pick('Rodzaj nabożeństwa', await names(db, 'service_categories'), asked.service_type)
  const leader_id = asked.leader ? (isNobody(asked.leader) ? null : await leaderId(db, member, asked.leader)) : member.leader?.id ?? null
  const { rows: [when] } = await db.query(`SELECT $1::date < ${TODAY} AS past, $1::date > ${TODAY} + 366 AS far`, [asked.date])
  if (when.past || when.far) throw new Refusal(400, 'Można założyć tylko nabożeństwo od dziś do roku naprzód.')
  const { created, service } = await insertService(db, {
    date: asked.date, time: asked.time, location_id: place.id, category_id: type.id, leader_id, name: asked.name ?? null,
  })
  return { created, service: shown(service), where: labelOf(service) }
}

// ── Słowniki ─────────────────────────────────────────────────────

export async function overview(db: Db, member: Member, withDescriptions: boolean) {
  const all = async (sql: string) => (await db.query(sql)).rows
  const counted = (table: string, column: string) => all(
    `SELECT n.name, count(v.id)::int AS services FROM ${table} n LEFT JOIN services v ON v.${column} = n.id GROUP BY n.id, n.name ORDER BY 2 DESC, 1`)
  const [data] = await all(
    `SELECT ${TODAY}::text AS today, (SELECT count(*)::int FROM songs) AS songs, (SELECT count(*)::int FROM services) AS services,
            (SELECT min(date)::text FROM services) AS first_service, (SELECT max(date)::text FROM services) AS last_service,
            (SELECT count(*)::int FROM service_songs WHERE status = 'sung') AS songs_sung,
            (SELECT count(*)::int FROM services WHERE worship_leader_id IS NULL) AS services_without_leader,
            (SELECT count(*)::int FROM service_songs ss JOIN services v ON v.id = ss.service_id WHERE ss.status = 'planned' AND v.date < ${TODAY}) AS still_planned_after_service`)
  return {
    you: { name: member.name, leader: member.leader?.name ?? null },
    ...data,
    leaders: await counted('worship_leaders', 'worship_leader_id'),
    places: await counted('locations', 'location_id'),
    service_types: await counted('service_categories', 'category_id'),
    events: await all(
      `SELECT e.name || ' (' || e.starts_on || ')' AS name, e.starts_on::text AS first_day, e.ends_on::text AS last_day,
              ARRAY(SELECT p.name FROM locations p WHERE p.id = ANY(e.location_ids) ORDER BY 1) AS places FROM events e ORDER BY e.starts_on DESC LIMIT 100`),
    collections: await all(`SELECT c.short_name AS short, c.name, count(s.id)::int AS songs FROM collections c LEFT JOIN songs s ON s.collection_id = c.id GROUP BY c.id, c.short_name, c.name ORDER BY 3 DESC`),
    tags: await all(
      `SELECT gc.name AS category, json_agg(json_build_object('name', g.name, 'songs', g.songs${withDescriptions ? `, 'description', g.description` : ''}) ORDER BY g.name) AS tags
         FROM tag_categories gc JOIN (
           SELECT t.category_id, t.name, t.description, (SELECT count(*)::int FROM song_tags st WHERE st.tag_id = t.id AND NOT st.pending_removal) AS songs FROM tags t
         ) g ON g.category_id = gc.id GROUP BY gc.name ORDER BY 1`),
  }
}
