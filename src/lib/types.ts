// ── Base DB types ────────────────────────────────────────────────

export interface Collection {
  id: string
  name: string
  short_name: string
}

export interface Song {
  id: string
  collection_id: string
  number: number
  title: string
  author: string | null
  author_image: string | null
  original_key: string | null
  minor: boolean | null
}

export interface TagCategory {
  id: string
  name: string
  user_editable: boolean
}

export interface Tag {
  id: string
  category_id: string | null
  name: string
  description: string | null
}

export interface SongTag {
  song_id: string
  tag_id: string
  source: 'confirmed' | 'user' | 'ai'
  pending_removal: boolean
}

export interface Location {
  id: string
  name: string
}

export interface ServiceCategory {
  id: string
  name: string
}

export interface WorshipLeader {
  id: string
  name: string
  /** Konto tej osoby; `null` = gość, może prowadzić nabożeństwo, ale się nie loguje. */
  auth_user_id: string | null
}

interface Service {
  id: string
  location_id: string
  category_id: string
  worship_leader_id: string | null
  date: string
  /** Godzina rozpoczęcia, „HH:MM" lub „HH:MM:SS" — Postgres `TIME`, zawsze pełny kwadrans. */
  start_time: string
  notes: string | null
  /** Własna nazwa; `null` = wystarczy kategoria. Na ekranie zawsze przez `nameOf`. */
  title: string | null
  /** Wydarzenie w kalendarzu zboru, z którego powstało nabożeństwo. */
  calendar_key: string | null
  /** Termin tego wydarzenia, który ktoś już widział: „RRRR-MM-DDTGG:MM:SS". */
  calendar_start: string | null
}

interface ServiceSong {
  id: string
  service_id: string
  song_id: string
  status: 'planned' | 'sung'
  song_order: number | null
  added_at: string
}

// ── Joined / enriched types ──────────────────────────────────────

export interface SongWithCollection extends Song {
  collection: Collection
}

interface SongTagWithTag extends SongTag {
  tag: Tag
  /** Otwarta propozycja AI stojąca za tym wierszem. */
  proposal?: { id: string; action: 'add' | 'remove'; reason: string } | null
}

export interface SongDetail extends SongWithCollection {
  song_tags: SongTagWithTag[]
}

export interface ServiceWithRefs extends Service {
  location: Location
  category: ServiceCategory
  leader: WorshipLeader | null
}

/** Spotkanie z kalendarza zboru, które można przyjąć jako nabożeństwo. */
export interface ServiceSuggestion {
  key: string
  date: string
  start_time: string
  title: string
  location_id: string
  category_id: string | null
  location: Location
  category: ServiceCategory | null
}

/** Obóz, konferencja albo odwiedziny z kalendarza zboru. */
export interface ChurchEvent {
  key: string
  name: string
  starts_on: string
  ends_on: string
  location_ids: string[]
}

export interface ServiceSongWithSong extends ServiceSong {
  song: SongWithCollection
}

// ── RPC return types ─────────────────────────────────────────────

/** Wiersz z `get_top_sung` — pieśń plus licznik zaśpiewań w danym zakresie. */
export interface TopSungRow {
  id: string
  collection_short_name: string
  number: number
  title: string
  author: string | null
  original_key: string | null
  minor: boolean | null
  sung_count: number
}
