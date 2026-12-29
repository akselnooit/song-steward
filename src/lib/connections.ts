// Dostępy programów przez MCP i ich dziennik. Czyste funkcje, bez importów, żeby testy uruchamiały ten plik wprost.

export interface Connection {
  id: string
  name: string
  /** Dokąd wróciła przeglądarka po zgodzie; `localhost` = program na urządzeniu tej osoby. */
  host: string
  userName: string
  mine: boolean
  createdAt: string
  lastUsedAt: string | null
  endedAt: string | null
  endedBy: 'user' | 'admin' | 'program' | 'misuse' | 'expired' | null
  calls: number
}

export interface LogEntry {
  id: number
  at: string
  tool: string
  title: string
  writes: boolean
  input: Record<string, unknown>
  /** `null` = przerwane w połowie, np. przez restart serwera. */
  ok: boolean | null
  summary: string | null
  connectionId: string
  clientName: string
  userName: string
}

export const placeOf = (host: string) => host === 'localhost' ? 'program na urządzeniu' : host

const ENDED: Record<NonNullable<Connection['endedBy']>, string> = {
  user: 'Dostęp odcięty przez właściciela konta',
  admin: 'Dostęp odcięty przez administratora',
  program: 'Rozłączony przez sam program',
  misuse: 'Odcięty automatycznie: ktoś próbował użyć starego klucza',
  expired: 'Wygasł, bo nikt go nie używał',
}
export const endedLabel = (c: Pick<Connection, 'endedBy'>) => c.endedBy && ENDED[c.endedBy]

export const callsLabel = (n: number) =>
  `${n} ${n === 1 ? 'użycie' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'użycia' : 'użyć'}`

const FIELDS: Record<string, string> = {
  text: 'szukany tekst', author: 'autor', from: 'od', to: 'do', leader: 'prowadzący', not_led_by: 'bez pieśni, które podaje',
  place: 'miejsce', service_type: 'rodzaj', event: 'wydarzenie', collection: 'zbiór', key: 'tonacja', tags: 'tagi', without_tags: 'bez tagów',
  min_times: 'co najmniej razy', max_times: 'najwyżej razy', not_sung_since: 'nieśpiewana od', sort: 'kolejność', group_by: 'podział',
  status: 'stan', with_tags: 'z tagami', song: 'pieśń', service_id: 'nabożeństwo', calendar_key: 'spotkanie z kalendarza', name: 'nazwa', date: 'dzień', time: 'godzina',
  oldest_first: 'od najstarszego', tag_descriptions: 'z opisami tagów', limit: 'najwyżej wierszy', offset: 'pominięte wiersze',
}

// Pola, w których program wybiera z gotowej listy. Reszta to słowa pytającego, więc zostaje dosłownie.
const CHOICES: Record<string, Record<string, string>> = {
  sort: { best_match: 'najlepsze trafienie', most_sung: 'najczęściej śpiewane', longest_ago: 'najdawniej śpiewane', number: 'po numerach', group: 'według podziału' },
  status: { sung: 'zaśpiewane', planned: 'zaplanowane', all: 'wszystkie' },
  group_by: {
    leader: 'prowadzący', place: 'miejsce', service_type: 'rodzaj', year: 'rok', quarter: 'kwartał', month: 'miesiąc', week: 'tydzień',
    weekday: 'dzień tygodnia', service: 'nabożeństwo', event: 'wydarzenie', position: 'kolejność w nabożeństwie', song: 'pieśń', collection: 'zbiór',
    author: 'autor', key: 'tonacja', tag: 'tag', tag_category: 'kategoria tagu',
  },
}

const valueOf = (name: string, value: unknown): string =>
  value === true ? 'tak' : value === false ? 'nie'
    : Array.isArray(value) ? value.map(v => valueOf(name, v)).join(', ') : CHOICES[name]?.[String(value)] ?? String(value)

/** O co pytał program. Puste pola i zerowe pominięcie nic nie znaczą, więc ich nie pokazujemy. */
export const askedLabel = (input: Record<string, unknown>) => Object.entries(input)
  .filter(([name, value]) => !(name === 'offset' && value === 0) && !(Array.isArray(value) && !value.length))
  .map(([name, value]) => `${FIELDS[name] ?? name}: ${valueOf(name, value)}`).join(' · ')
