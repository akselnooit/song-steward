import { createMcpHandler, McpServer, requireBearerAuth } from '@modelcontextprotocol/server'
import type { Context } from 'hono'
import { z } from 'zod'
import { config } from './config.ts'
import { Refusal } from './errors.ts'
import { logged, mcpUrl, SCOPE, verifyAccessToken, type Member } from './oauth.ts'
import { asMember, createService, exportRows, groups, listServices, overview, planSong, searchSongs, songDetails, statistics } from './songbook.ts'

// Serwer MCP: te same dane co w aplikacji, dla dowolnego programu, który zna ten standard
// (obecna wersja 2026-07-28, a przez pakiet MCP także starsze). Nic tu nie zależy od konkretnego
// asystenta. Każde narzędzie działa z prawami zalogowanej osoby i zostawia wpis w dzienniku.

const INSTRUCTIONS = `Song Steward: pieśni i nabożeństwa zespołu uwielbienia.
- Zacznij od get_overview: podaje, kim jest pytający, dzisiejszą datę oraz nazwy prowadzących, miejsc, rodzajów nabożeństw i tagów.
- Pieśń wskazuje się zbiorem i numerem, np. „DP 12”. W polach „leader” słowo „ja” oznacza zalogowaną osobę.
- Prowadzący jest zapisany przy całym nabożeństwie, a nie przy pojedynczej pieśni. „Pieśni, które podaje X” to pieśni z nabożeństw prowadzonych przez X.
- Statystyki liczą tylko pieśni zaśpiewane, bez zaplanowanych.
- Nabożeństwo może należeć do wydarzenia (obóz, konferencja). „not_created_yet” w list_services to spotkania z kalendarza zboru, których nikt jeszcze nie założył w aplikacji.
- Do porównania dwóch osób służy search_songs z leader i not_led_by. Do własnych wykresów i pulpitów: get_statistics albo export_songs_sung.
- Zmieniać dane mogą tylko plan_song i create_service. Używaj ich wyłącznie na wyraźną prośbę, a potem powiedz, na które nabożeństwo trafiła pieśń i czy zostało przy tym założone.`

// ── Pola ─────────────────────────────────────────────────────────

const name = z.string().trim().min(1).max(100)
const date = z.iso.date()

const scope = {
  from: date.optional().describe('Od tego dnia włącznie, RRRR-MM-DD'),
  to: date.optional().describe('Do tego dnia włącznie, RRRR-MM-DD'),
  leader: name.optional().describe('Prowadzący: imię lub nazwisko, „ja” albo „brak” (nabożeństwa bez prowadzącego)'),
  place: name.optional().describe('Miejsce nabożeństwa'),
  service_type: name.optional().describe('Rodzaj nabożeństwa'),
  event: name.optional().describe('Obóz albo konferencja, nazwa z get_overview'),
}
const songScope = {
  collection: name.optional().describe('Skrót zbioru, np. DP'),
  key: z.string().trim().min(1).max(12).optional().describe('Tonacja: G (dur i moll), G-dur albo E-moll'),
  tags: z.array(name).max(10).optional().describe('Pieśń musi mieć wszystkie te tagi'),
  without_tags: z.array(name).max(10).optional().describe('Pieśń nie może mieć żadnego z tych tagów'),
}
const paged = (usual: number, max: number) => ({
  limit: z.number().int().min(1).max(max).default(usual).describe(`Ile wierszy, najwyżej ${max}`),
  offset: z.number().int().min(0).default(0).describe('Ile wierszy pominąć. Pole „total” w odpowiedzi mówi, ile jest wszystkich'),
})
const song = z.string().trim().min(1).max(200)
const quarter = z.string().regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, 'Godzina GG:MM, co kwadrans')

// ── Opisy do dziennika ───────────────────────────────────────────

/** Pierwsze pozycje wprost, reszta jako liczba: z dziennika ma być widać, co zostało pobrane. */
function listed(items: string[], shown = 8) {
  return items.length > shown ? `${items.slice(0, shown).join(', ')} i ${items.length - shown} innych` : items.join(', ')
}
const portion = (got: number, total: number, items: string[]) => `${got} z ${total}${got ? `: ${listed(items)}` : ''}`

// ── Narzędzia ────────────────────────────────────────────────────

interface Result { summary: string; data: object }
interface Tool<S extends z.ZodRawShape = z.ZodRawShape> {
  title: string
  description: string
  input: S
  writes?: boolean
  run: (db: Parameters<Parameters<typeof asMember>[1]>[0], member: Member, input: z.infer<z.ZodObject<S>>) => Promise<Result>
}
const tool = <S extends z.ZodRawShape>(definition: Tool<S>) => definition as unknown as Tool

export const tools: Record<string, Tool> = {
  get_overview: tool({
    title: 'Słowniki i stan danych',
    description: 'Kim jest pytający, dzisiejsza data, zakres danych oraz wszystkie nazwy do filtrowania: prowadzący, miejsca, rodzaje nabożeństw, wydarzenia, zbiory i tagi. Pokazuje też braki, które wpływają na statystyki.',
    input: { tag_descriptions: z.boolean().optional().describe('Dołącz opisy, kiedy używa się każdego tagu') },
    run: async (db, member, input) => ({
      summary: 'Listy prowadzących, miejsc, rodzajów nabożeństw, wydarzeń, zbiorów i tagów',
      data: await overview(db, member, input.tag_descriptions ?? false),
    }),
  }),

  search_songs: tool({
    title: 'Szukanie i ranking pieśni',
    description: 'Pieśni według tytułu, numeru, tagów, tonacji i historii śpiewania. Przy każdej: ile razy i kiedy ją śpiewano w wybranym zakresie. Najczęstsze: sort=most_sung. Nieśpiewane nigdy: max_times=0. Pieśni, które podaje Ruben, a ja nie: leader=„Ruben”, not_led_by=„ja”.',
    input: {
      text: song.optional().describe('Tytuł, autor, numer (np. „DP 12”), początek po norwesku albo początek refrenu'),
      author: name.optional().describe('Fragment nazwiska autora'),
      ...scope,
      not_led_by: name.optional().describe('Bez pieśni, które ten prowadzący podawał w tym samym zakresie. Prowadzący: imię lub nazwisko albo „ja”'),
      ...songScope,
      min_times: z.number().int().min(0).optional().describe('Zaśpiewana w wybranym zakresie co najmniej tyle razy'),
      max_times: z.number().int().min(0).optional().describe('Zaśpiewana w wybranym zakresie najwyżej tyle razy'),
      not_sung_since: date.optional().describe('Nieśpiewana od tego dnia, RRRR-MM-DD'),
      sort: z.enum(['best_match', 'most_sung', 'longest_ago', 'number']).optional().describe('Kolejność. Domyślnie najlepsze trafienie dla tekstu, a bez tekstu najczęściej śpiewane'),
      ...paged(50, 250),
    },
    run: async (db, member, input) => {
      const data = await searchSongs(db, member, input)
      return { data, summary: `Pieśni ${portion(data.songs.length, data.total, data.songs.map(s => s.song as string))}` }
    },
  }),

  get_song: tool({
    title: 'Pieśń i jej historia',
    description: 'Jedna pieśń: autor, tonacja, tagi i pełna lista nabożeństw, na których była zaśpiewana albo zaplanowana.',
    input: { song: song.describe('Zbiór i numer, np. „DP 12”, albo tytuł') },
    run: async (db, _member, input) => {
      const data = await songDetails(db, input.song)
      return { data, summary: `${data.song} ${data.title}, historia: ${data.history.length}` }
    },
  }),

  list_services: tool({
    title: 'Nabożeństwa i ich pieśni',
    description: 'Nabożeństwa od najnowszego, każde z listą pieśni zaśpiewanych i zaplanowanych w kolejności. „upcoming” oznacza dzisiejsze i przyszłe. Osobno „not_created_yet”: nadchodzące spotkania z kalendarza zboru, których jeszcze nie założono.',
    input: { ...scope, oldest_first: z.boolean().optional().describe('Od najstarszego'), ...paged(20, 200) },
    run: async (db, member, input) => {
      const data = await listServices(db, member, input)
      return { data, summary: `Nabożeństwa ${portion(data.services.length, data.total, data.services.map(s => `${s.date} ${s.place}`))}${data.not_created_yet.length ? `, z kalendarza: ${data.not_created_yet.length}` : ''}` }
    },
  }),

  get_statistics: tool({
    title: 'Statystyki',
    description: 'Liczy zaśpiewane pieśni w dowolnym podziale: ile pieśni, ile różnych, na ilu nabożeństwach i ile średnio na nabożeństwo. Podziały można łączyć, np. leader i month. Bez podziału zwraca jeden wiersz z sumą. „services” to nabożeństwa, na których zaśpiewano choć jedną z liczonych pieśni.',
    input: {
      group_by: z.array(z.enum(groups)).max(3).default([]).describe('Podział. position to kolejność pieśni w nabożeństwie (1 = pierwsza). Przy tag i tag_category pieśń liczy się w każdym swoim tagu, więc wierszy nie wolno sumować'),
      ...scope, ...songScope,
      sort: z.enum(['most_sung', 'group']).optional().describe('Od najczęstszych albo według podziału. Podziały czasowe domyślnie idą po kolei'),
      ...paged(100, 1000),
    },
    run: async (db, member, input) => {
      const data = await statistics(db, member, input)
      const labels = data.rows.map(row => input.group_by.map(g => row[g]).join(' / '))
      return { data, summary: input.group_by.length ? `Statystyki, wiersze ${portion(data.rows.length, data.total, labels)}` : 'Statystyki, jedna suma' }
    },
  }),

  export_songs_sung: tool({
    title: 'Pobranie surowych danych',
    description: 'Każde wykonanie pieśni jako osobny wiersz: data, miejsce, prowadzący, pieśń, tonacja. Do własnych obliczeń, wykresów i pulpitów, gdy get_statistics nie wystarcza. „columns” to nazwy kolumn dla tablic w „rows”.',
    input: {
      ...scope, ...songScope,
      status: z.enum(['sung', 'planned', 'all']).default('sung').describe('Zaśpiewane, tylko zaplanowane albo wszystkie'),
      with_tags: z.boolean().optional().describe('Dołącz tagi każdej pieśni'),
      ...paged(500, 1000),
    },
    run: async (db, member, input) => {
      const data = await exportRows(db, member, input)
      const days = data.rows.map(row => row[0])
      return { data, summary: `Surowe dane, wiersze ${data.rows.length} z ${data.total}${days.length ? `, od ${days[0]} do ${days.at(-1)}` : ''}` }
    },
  }),

  plan_song: tool({
    title: 'Dodanie pieśni do planu',
    description: 'Dodaje pieśń do zaplanowanych na końcu listy nabożeństwa. Bez wskazania nabożeństwa wybiera najbliższe w zborze tej osoby. Jeśli najbliższe jest dopiero w kalendarzu zboru, najpierw je zakłada, a prowadzącym zostaje zalogowana osoba. Gdy pieśń albo nabożeństwo nie są jednoznaczne, niczego nie zapisuje i zwraca możliwości do wyboru. Niczego nie usuwa.',
    writes: true,
    input: {
      song: song.describe('Zbiór i numer, np. „DP 12”, albo tytuł'),
      service_id: z.uuid().optional().describe('Nabożeństwo z list_services. Pomiń, jeśli chodzi o najbliższe'),
      calendar_key: z.string().min(1).max(200).optional().describe('Spotkanie z „not_created_yet” w list_services, zamiast service_id'),
      date: date.optional().describe('Dzień nabożeństwa, RRRR-MM-DD'),
      place: scope.place,
    },
    run: async (db, member, input) => {
      const data = await planSong(db, member, input)
      const text = data.added ? 'Dodano do planu' : data.already === 'sung' ? 'Bez zmian, już zaśpiewana' : 'Bez zmian, już jest w planie'
      return { data, summary: `${text}: ${data.song} (${data.where})${data.service_created_from_calendar ? '. Nabożeństwo założono z kalendarza' : ''}` }
    },
  }),

  create_service: tool({
    title: 'Założenie nabożeństwa',
    description: 'Zakłada nadchodzące nabożeństwo, żeby można było planować na nie pieśni. O brakujące dane zapytaj, nie zgaduj. Jeśli w tym miejscu o tej porze jest już nabożeństwo, zwraca istniejące.',
    writes: true,
    input: {
      date: date.describe('Dzień, RRRR-MM-DD'),
      time: quarter.describe('Godzina GG:MM, co kwadrans'),
      place: name.describe('Miejsce nabożeństwa'),
      service_type: name.describe('Rodzaj nabożeństwa'),
      leader: name.optional().describe('Prowadzący: imię lub nazwisko, „ja” albo „brak”. Domyślnie zalogowana osoba'),
      name: z.string().trim().min(1).max(120).optional().describe('Własna nazwa. Bez niej zostaje nazwa z kalendarza albo sam rodzaj'),
    },
    run: async (db, member, input) => {
      const data = await createService(db, member, input)
      return { data, summary: `${data.created ? 'Założono nabożeństwo' : 'Bez zmian, takie nabożeństwo już jest'}: ${data.where}` }
    },
  }),
}

/** Osobny serwer na każde zapytanie, zbudowany dla osoby, do której należy klucz. */
function serverFor(member: Member): McpServer {
  const server = new McpServer({ name: 'song-steward', title: 'Song Steward', version: config.version }, { instructions: INSTRUCTIONS })
  for (const [id, { title, description, input, writes, run }] of Object.entries(tools)) {
    server.registerTool(id, {
      title, description, inputSchema: z.object(input),
      annotations: { title, readOnlyHint: !writes, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async args => {
      try {
        const { data } = await logged(member, id, args, () => asMember(writes ? 'READ WRITE' : 'READ ONLY', db => run(db, member, args)))
        return { content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: data as Record<string, unknown> }
      } catch (err) {
        return { content: [{ type: 'text' as const, text: (err as Error).message }], isError: true }
      }
    })
  }
  return server
}

const gate = requireBearerAuth({
  verifier: { verifyAccessToken },
  requiredScopes: [SCOPE],
  resourceMetadataUrl: `${config.publicUrl}/.well-known/oauth-protected-resource/mcp`,
  expectedResource: new URL(mcpUrl),
})
const handler = createMcpHandler(({ authInfo }) => serverFor(authInfo!.extra!.member as Member))

/**
 * Standard każe sprawdzać nagłówek Origin, żeby obca strona nie podszyła się pod serwer przez
 * podmianę DNS. U nas chroni przed tym HTTPS i klucz w nagłówku, więc odrzucamy tylko strony bez
 * HTTPS. Pozostałe wpuszczamy, bo asystent może działać pod dowolnym adresem.
 */
function trustedOrigin(origin: string | undefined): boolean {
  if (!origin?.startsWith('http:')) return true
  return URL.canParse(origin) && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)
}

export async function serveMcp(c: Context): Promise<Response> {
  if (!trustedOrigin(c.req.header('origin'))) throw new Refusal(403, 'Niedozwolone źródło żądania.')
  const auth = await gate(c.req.raw)
  return auth instanceof Response ? auth : handler.fetch(c.req.raw, { authInfo: auth })
}
