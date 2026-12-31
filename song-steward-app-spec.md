# Specyfikacja aplikacji: Song Steward

> Ostatnia aktualizacja: październik 2026 (v2 — Vite + React, logowanie, RLS, godzina nabożeństwa)
>
> Ten plik opisuje **stan faktyczny** aplikacji. Zasady pracy i stack: `CLAUDE.md`. Docelowy design: `design_handoff_song_steward/`. Pomysły na przyszłość: `TODO.md`.

## 1. Cel i kontekst

**Song Steward** to aplikacja webowa (PWA) dla osób prowadzących pieśni w ewangelicznym kościele. Umożliwia zarządzanie bazą pieśni, planowanie i rejestrowanie pieśni na nabożeństwach oraz szybkie wyszukiwanie pieśni po tagach — także w trakcie nabożeństwa, na telefonie, jedną ręką.

Nazwa nawiązuje do biblijnej koncepcji *stewardship* — odpowiedzialnego zarządzania tym, co zostało powierzone. Lider muzyczny jest stewardem repertuaru pieśni zboru.

**Użytkownicy:** kilku liderów (m.in. Aksel, Edwin, Ruben, Torstein). Wszyscy pracują na jednej wspólnej bazie. Dostęp tylko po zalogowaniu, konta zakłada administrator (patrz §10).

---

## 2. Stack technologiczny

| Warstwa | Technologia |
|---|---|
| Frontend | Vite + React 19 + TypeScript |
| Routing | react-router-dom (`createHashRouter`) |
| Styl | Tailwind CSS v4 + tokeny designu jako zmienne CSS (motyw jasny/ciemny) |
| Cache / zapytania | TanStack Query (optymistyczne UI dla mutacji) |
| Walidacja | zod (`src/lib/schemas.ts`) |
| Serwer | Node 24 + Hono (`server/`): logowanie, użytkownicy, pliki strony |
| Baza danych | PostgreSQL 18, zapytania przez PostgREST, RLS |
| Asystenci AI | Serwer MCP (`/mcp`, standard 2026-07-28, oficjalny pakiet `@modelcontextprotocol/server`), logowanie OAuth 2.1 kontem użytkownika |
| Hosting | Serwer domowy: Docker + Tailscale Funnel; obraz buduje GitHub Actions z `main` |
| Ikony | Lucide React |
| Drag & drop | @dnd-kit |

**Zasady architektury:**
- Prosta, płaska struktura folderów, minimalna liczba zależności
- Każdy plik ma jeden, jasny cel
- Hash routing (bez wyjątków)
- Ciężkie obliczenia (statystyki, filtrowanie AND/NOT) docelowo jako funkcje SQL

---

## 3. Schemat bazy danych (PostgreSQL)

Pliki w `db/migrations/` uruchamia po kolei `server/migrate.ts`:

| Plik | Zawartość |
|---|---|
| `001_app.sql` | Tabele pieśni i nabożeństw, funkcje statystyk `get_top_sung`, `get_never_sung` |
| `002_auth.sql` | Schemat `auth` (użytkownicy, sesje, klucze, zaproszenia, kody), uprawnienia i RLS |
| `008_calendar.sql` | Propozycje nabożeństw z kalendarza zboru i połączenie nabożeństwa z wydarzeniem |
| `009_events.sql` | Własna nazwa nabożeństwa oraz obozy i konferencje z kalendarza zboru |
| `010_connections.sql` | Dostępy asystentów AI, ich klucze i dziennik wywołań (schemat `auth`) |

Folder `supabase/` opisuje starą bazę, zostawioną na wypadek powrotu.

### `collections` — Zbiory pieśni
```sql
id UUID PK, name TEXT NOT NULL, short_name TEXT NOT NULL, created_at TIMESTAMPTZ
```

### `songs` — Pieśni
```sql
id UUID PK,
collection_id UUID → collections ON DELETE CASCADE,
number INTEGER NOT NULL,
title TEXT NOT NULL,
author TEXT,
author_image TEXT,        -- URL zdjęcia autora (SongTreasures)
author_id TEXT,           -- ID autora z SongTreasures
original_key TEXT,        -- tonacja, np. "G", "Am"
minor BOOLEAN,            -- true = mol, false = dur
needs_chorus BOOLEAN NOT NULL DEFAULT true,  -- false = refrenu do szukania nie trzeba dopisywać
created_at TIMESTAMPTZ,
UNIQUE (collection_id, number)
```

### `tag_categories` — Kategorie tagów
```sql
id UUID PK, name TEXT NOT NULL UNIQUE,
user_editable BOOLEAN NOT NULL DEFAULT true,  -- false = tagi tylko do odczytu
created_at TIMESTAMPTZ
```
`user_editable = false` ma tylko kategoria **Tagi SSF**.

### `tags` — Tagi
```sql
id UUID PK, category_id UUID → tag_categories ON DELETE SET NULL,
name TEXT NOT NULL UNIQUE, description TEXT, created_at TIMESTAMPTZ
```

### `song_tags` — Przypisanie tagów do pieśni
```sql
song_id UUID → songs ON DELETE CASCADE,
tag_id  UUID → tags  ON DELETE CASCADE,
source TEXT NOT NULL DEFAULT 'confirmed' CHECK (source IN ('confirmed','user','ai')),
pending_removal BOOLEAN NOT NULL DEFAULT false,
proposal_id UUID → tag_proposals ON DELETE SET NULL,   -- otwarta propozycja AI za tym wierszem
PRIMARY KEY (song_id, tag_id)
```
- `confirmed` — zatwierdzone (niebieskie)
- `user` — dodane w aplikacji, czeka na moderację (bursztynowe)
- `ai` — zaproponowane przez AI, czeka na decyzję (fiolet z przejściem w róż)
- `pending_removal = true` — ktoś zgłosił usunięcie zatwierdzonego tagu, czeka na moderację

### `tag_proposals` — Propozycje AI
```sql
id UUID PK, song_id UUID → songs, tag_id UUID → tags,
action TEXT CHECK (action IN ('add','remove')),
reason TEXT NOT NULL,                 -- dlaczego, jednym zdaniem
created_at TIMESTAMPTZ, decided_at TIMESTAMPTZ,
accepted BOOLEAN                      -- NULL = czeka na decyzję
```
Propozycja działa od razu: `add` wstawia tag ze źródłem `ai`, a `remove` ustawia `pending_removal`. Odrzuconej AI nie proponuje drugi raz.

### `song_lines` — Wersy do szukania
```sql
song_id UUID → songs ON DELETE CASCADE,
part     TEXT CHECK (part IN ('verse','chorus')),   -- pierwsza zwrotka albo refren
language TEXT CHECK (language IN ('pl','no')),
text TEXT NOT NULL,                                 -- jeden wers, najwyżej 120 znaków
created_at TIMESTAMPTZ,
PRIMARY KEY (song_id, part, language)
```
Limit pilnuje, żeby nie trafił tu cały tekst pieśni: na to potrzebna jest zgoda wydawcy. Norweskie początki to norweskie tytuły z Song Treasures.

### `locations`, `service_categories` — Słowniki
```sql
id UUID PK, name TEXT NOT NULL UNIQUE, created_at TIMESTAMPTZ
```

### `worship_leaders` — Prowadzący muzykę
```sql
id UUID PK, name TEXT NOT NULL,
auth_user_id UUID UNIQUE → auth.users,   -- konto tej osoby; ustawia administrator
created_at TIMESTAMPTZ
```
Prowadzący bez konta to „Gość — brak konta" (można go wybrać na nabożeństwie, ale nie loguje się).

### `services` — Nabożeństwa
```sql
id UUID PK,
location_id UUID NOT NULL → locations ON DELETE RESTRICT,
category_id UUID NOT NULL → service_categories ON DELETE RESTRICT,
worship_leader_id UUID → worship_leaders ON DELETE SET NULL,
date DATE NOT NULL,
start_time TIME NOT NULL,   -- zawsze pełny kwadrans (CHECK services_start_time_quarter)
title TEXT,                 -- własna nazwa, zwykle z kalendarza; pusta = wystarczy kategoria
notes TEXT,
created_at TIMESTAMPTZ,
calendar_key TEXT,          -- wydarzenie w kalendarzu zboru, z którego powstało (albo oba pola puste)
calendar_start TIMESTAMP    -- termin tego wydarzenia, który ktoś już widział
```
Unikalny indeks `services_unique_slot (date, start_time, location_id)` — dwa nabożeństwa w tym samym miejscu i czasie są niemożliwe.

### `service_suggestions` — Propozycje z kalendarza zboru
```sql
key TEXT PK,                -- stały identyfikator wydarzenia
location_id UUID NOT NULL → locations ON DELETE CASCADE,
category_id UUID → service_categories ON DELETE SET NULL,
date DATE NOT NULL, start_time TIME NOT NULL, title TEXT NOT NULL
```
To nie są nabożeństwa: nie liczą się do statystyk ani historii. Aurora co 10 minut wysyła spotkania z kalendarzy zboru na `POST /api/calendar` (`server/calendar.ts`), a każda przesyłka podmienia całą tabelę. Zostaje najbliższe 30 dni.

Co pokazać i z jaką kategorią, decydują reguły bez AI (`server/suggestions.ts`):
- „Nabożeństwo” i „møte” zawsze; próby, wynajem i sprzątanie nigdy.
- O pozostałych tytułach decyduje historia: tytuł, który był w kalendarzu co najmniej 4 razy, widać, jeśli zespół zapisał co najmniej ćwierć z ostatnich 12 spotkań. Przy nowych tytułach liczą się słowa, np. „fest” albo „koncert”.
- Kategoria: najpierw ta, którą ten tytuł miał w tym miejscu i dniu tygodnia, potem słowa w tytule, potem zwyczaj miejsca w tym dniu, na końcu „Ogólne”.

### `events` — Obozy, konferencje i odwiedziny
```sql
key TEXT PK,                -- stały identyfikator wpisu w kalendarzu
name TEXT NOT NULL,
starts_on DATE NOT NULL, ends_on DATE NOT NULL,
location_ids UUID[] NOT NULL  -- zwykle jedna; dwie, gdy wpis jest w kalendarzach obu zborów
```
Aurora wysyła kilkudniowe wpisy z kalendarzy zboru razem ze spotkaniami. `server/events.ts` odrzuca wynajem, rezerwacje, ferie i wpisy dłuższe niż 10 dni, a miejsce bierze najpierw z tytułu („na Majorkę”), potem z kalendarza. Wyjazd w miejsce spoza listy lokalizacji obejmuje tylko lokalizacje bez własnego kalendarza (np. „w Tarnopolu” → Ukraina). Minione wydarzenia zostają.

Nabożeństwo należy do wydarzenia przez miejsce i datę (`src/lib/events.ts`), bez zapisywania tego w bazie. Dlatego grupują się też stare nabożeństwa i nikt niczego nie przypisuje.

### `service_songs` — Pieśni na nabożeństwie
```sql
id UUID PK,
service_id UUID → services ON DELETE CASCADE,
song_id    UUID → songs    ON DELETE CASCADE,
status TEXT NOT NULL CHECK (status IN ('planned','sung')),
song_order INTEGER,
added_at TIMESTAMPTZ
```

### Funkcje RPC (`03_rpc.sql`)
- `get_top_sung(p_location_id, p_leader_id, p_months, p_tag_ids_include, p_tag_ids_exclude, p_limit)` — najczęściej śpiewane; tagi include = AND, exclude = NOT. Używana na pulpicie (tylko z `p_location_id`).
- `propose_tag_change(pieśń, tag, 'add'|'remove', powód)` — zapisuje i stosuje propozycję AI; `decide_tag_proposals(przyjęte[], odrzucone[])` — jedna decyzja o wielu; `reopen_tag_proposals(id[])` — „Cofnij”.
- `get_never_sung(...)` — te same parametry; obecnie **nieużywana** przez aplikację.

---

## 4. Struktura projektu

```
song-steward/
├── src/
│   ├── main.tsx              # Start: motyw, UpdateBanner, kopia danych w telefonie
│   ├── sw.js                 # Pliki aplikacji w telefonie (service worker, składa go vite.config.ts)
│   ├── fonts.css             # Czcionki z naszego serwera
│   ├── router.tsx            # createHashRouter + ProtectedRoute
│   ├── index.css             # Tokeny designu (OKLCH), motywy, style bazowe
│   ├── screens/              # Dashboard, Songs, Services, Live, Settings, Moderation, Login, Invite, Users, Connect, Connections…
│   ├── components/           # Layout, TabBar, SongOverlay, ServiceForm, NewServiceSheet, NotesEditor,
│   │   │                     # UpdateBanner, SyncIndicator, EchoGame, ProtectedRoute…
│   │   └── ui/               # TagPill, SongCard, Sheet, LocationChip, TimePicker, Scrubber…
│   ├── contexts/             # SongOverlayContext (globalny podgląd pieśni)
│   ├── hooks/                # useLongPress, useLocationFilter, useTheme, useWakeLock,
│   │                         # useNotesAutosave, useVersionCheck, useCurrentUser…
│   └── lib/
│       ├── db.ts             # Zapytania o dane (PostgREST przez nasz serwer)
│       ├── api.ts            # Wywołania /api (logowanie, użytkownicy)
│       ├── session.ts        # Kto jest zalogowany
│       ├── types.ts          # Typy TypeScript (tabele + RPC)
│       ├── schemas.ts        # Schematy zod
│       ├── search.ts         # Szukanie pieśni
│       ├── songList.ts       # Filtry tagów, statystyki i porządek listy pieśni
│       ├── setlist.ts        # Kolejność pieśni na nabożeństwie, kolizje terminów
│       └── queries/          # Zapytania i mutacje TanStack Query
├── server/                   # Serwer: sesje, klucze, Telegram, użytkownicy, migracje
│   ├── mcp.ts                # Narzędzia MCP; songbook.ts = ich zapytania
│   ├── oauth.ts              # Zgoda, klucze i dziennik asystentów; clients.ts = skąd wiemy, jaki to program
├── db/migrations/            # Schemat i migracje SQL (patrz §3)
├── deploy/                   # Pliki serwera domowego (compose, kopie, aktualizacje)
├── tests/                    # Testy serwera na prawdziwej bazie
│   └── app/                  # Testy aplikacji: szukanie, filtry, statystyki, kolejność, daty (bez bazy)
├── moved/                    # Strona „nowy adres” dla GitHub Pages
├── supabase/                 # Stara baza, tylko do wglądu
├── scripts/
│   ├── backup.mjs            # npm run backup
│   └── generate-icons.js     # Ikony PWA
├── design_handoff_song_steward/  # Specyfikacja designu + prototyp
├── public/                   # Ikony, manifest PWA
├── .github/workflows/        # release.yml (testy i obraz), moved.yml (stary adres)
├── backups/                  # Backupy bazy (gitignore)
└── data/                     # Surowe dane i skrypty importu SongTreasures (gitignore)
```

---

## 5. Funkcjonalności

### 5.0 Nawigacja i elementy wspólne

- Trasy: `/login`, `/invite/:key` i `/connect` (same proszą o zalogowanie); za logowaniem: `/` (Pulpit), `/songs`, `/services`, `/live/:id`, `/event/:key`, `/settings`, `/connections`, `/moderation`, `/tag-proposals`, a tylko dla administratora `/users` i `/choruses`. Stara trasa `/search` przekierowuje na `/songs`.
- Dolny pasek zakładek: **Pulpit**, **Pieśni**, **Nabożeństwa**. Ekrany Live, Ustawienia i Moderacja są bez paska.
- **Globalny filtr lokalizacji** (`localStorage['ss_location_id']`) — jedno źródło prawdy dla całej aplikacji, synchronizowane między kartami. Chip lokalizacji: bez filtra = ikona pinezki, z filtrem = chip z nazwą; tap → Ustawienia → Preferencje.
- **SongOverlay** — globalny arkusz z podglądem pieśni, otwierany z każdej listy (nigdy osobna strona `/songs/:id`); patrz §5.6.
- **SyncIndicator** — cienki pasek „zapisywanie" (po 400 ms trwania zapisu) i komunikat, czego nie zapisano, z przyciskiem „Ponów". Bez zasięgu pokazuje pastylkę „Brak zasięgu”, a gdy coś czeka na wysłanie, prosi, żeby nie zamykać aplikacji. Zapisy pieśni i tagów widać na ekranie od razu; przy zerwanym połączeniu aplikacja sama próbuje jeszcze dwa razy.
- **Szukanie** (`src/lib/search.ts`) — bez polskich znaków („zrodlo"), zbiór z numerem („km 12", „KM12", „nhv 3" = NDP), słowa w dowolnej kolejności, przecinki bez znaczenia. Dokładny numer i początek tytułu są pierwsze. Od trzech liter szuka też w wersach z `song_lines` (norweski początek, refren). Gdy to wers pasuje najlepiej, widać go pod tytułem z wyróżnionymi słowami.
- **Cofanie** (`UndoToast`) — po dodaniu, oznaczeniu i usunięciu pieśni oraz po decyzji o propozycjach AI, przez 8 s.
- **Kolory** — paleta „Nocny granat” (tokeny w `src/index.css`). Napisy mają kontrast co najmniej 4,5 : 1.
- **Ekran awarii** (`ErrorScreen`) — po polsku, z przyciskiem „Otwórz ponownie". Kasuje też kopię danych w telefonie, bo to ona mogła wywołać awarię.
- **Tag pill** — tap = dołącz, przytrzymanie ~500 ms lub prawy przycisk = wyklucz; ruch >8 px anuluje.

### 5.1 Pulpit (`/`)

- Powitanie „Dzień dobry" + imię zalogowanego prowadzącego, chip lokalizacji, ikona ustawień.
- **Nadchodzące nabożeństwa** (do 3 godzin od rozpoczęcia, `isOver`): jedno = karta, kilka = karuzela. Karta pokazuje „DZIŚ" albo „za N dni”, datę i godzinę, kategorię, lokalizację, prowadzącego i licznik „X zaśpiewanych / Y zaplanowanych”. „Otwórz” prowadzi do Live.
- **Baner moderacji** „Moderacja tagów · N oczekujących zmian”, gdy jest coś do zatwierdzenia.
- **Propozycje z kalendarza zboru** na najbliższe 7 dni stoją w tej samej karuzeli, z przerywanym obrysem i podpisem „Z kalendarza”. Z wybraną lokalizacją widać tylko propozycje z niej, bez lokalizacji ze wszystkich. Przycisk otwiera wypełniony formularz; nabożeństwo powstaje dopiero po „Utwórz i otwórz”. Od godziny przed spotkaniem do dwóch godzin po jego początku karta jest pierwsza i ma przycisk „Zaczynamy”, chyba że o tej porze jest już zapisane nabożeństwo.
- Propozycja znika, gdy w tym samym miejscu i dniu jest nabożeństwo z godziną różną najwyżej o 60 minut, także dodane ręcznie. Nieprzyjęta znika po swoim dniu.
- Gdy zbór przesunie spotkanie, z którego powstało nabożeństwo, pod kartami i na ekranie Live pojawia się „W kalendarzu jest teraz 19:30. Zmienić?”. „Zostaw” zamyka pytanie do następnej zmiany.
- Przycisk **„Nowe nabożeństwo”** (arkusz NewServiceSheet).
- **„Ostatnio odbyte”** — poziomy pasek do 10 ostatnich nabożeństw, które zaczęły się co najmniej 3 godziny temu, + kafelek „Więcej” (→ `/services`).
- **„Najczęściej śpiewane”** — top 5 z RPC `get_top_sung`, zawężone tylko globalną lokalizacją.

### 5.2 Pieśni (`/songs`)

- Wyszukiwarka „Tytuł, wers, autor, numer lub tag”.
- **Sortowanie:** „Numer” (kolejność zbiorów DP → KM → pozostałe), „Dawno” (najpierw nigdy nieśpiewane, potem najdawniej śpiewane), „Często” (liczba zaśpiewań malejąco). W trybach statystyk zamiast autora i tonacji widać `N×`, „nigdy” albo względny czas. Statystyki uwzględniają globalną lokalizację i są **liczone na telefonie** (z `service_songs` + `services`).
- **„Zawęź”** — do 12 podpowiedzi tagów: bez wpisanego tekstu najczęstsze tagi wśród wyników; z tekstem tagi pasujące nazwą. Wybór tagu kasuje wpisany tekst, jeśli był częścią nazwy tagu.
- **Arkusz „Filtry”**: zbiory oraz tagi pogrupowane w kategorie (akordeon, kłódka przy kategoriach tylko do odczytu). Tagi include = **AND**, exclude = **NOT**.
- Aktywne filtry jako pigułki + „Wyczyść wszystko”. Zapamiętywane w `localStorage`: `ss-songs-cols`, `ss-songs-inc`, `ss-songs-exc`, `ss-songs-sort`.
- Do filtrowania liczą się tagi bez `pending_removal` (także jeszcze niezatwierdzone tagi `user`).
- **Scrubber** — szybkie przewijanie przy prawej krawędzi (tryb „Numer”, powyżej 40 wyników).
- Pieśni z dzisiejszego nabożeństwa są oznaczone jako zaplanowane lub zaśpiewane.

### 5.3 Nabożeństwa (`/services`)

- Nabożeństwa w globalnej lokalizacji: „Nadchodzące” od najbliższego (z trwającym), niżej odbyte (po 3 godzinach od rozpoczęcia) w miesiącach od najnowszego, z liczbą zaśpiewanych pieśni.
- Pod nimi „Z kalendarza”: propozycje na najbliższe 30 dni, na początku trzy; tapnięcie otwiera wypełniony formularz.
- Obozy, konferencje i odwiedziny stoją na liście w jednym kawałku pod swoją nazwą, jeśli mają co najmniej dwa nabożeństwa lub propozycje. Nazwa otwiera ekran wydarzenia (§5.3a).
- Usuwanie jest w edycji nabożeństwa (ołówek na ekranie Live), z pytaniem.
- „+” otwiera NewServiceSheet. Pozycja przewinięcia jest pamiętana w obrębie sesji.

**NewServiceSheet / edycja nabożeństwa:** data (domyślnie dziś), **godzina — obowiązkowa, bez wartości domyślnej** (szybkie kafelki 11:00, 12:00, 19:00, 20:00 lub „Inna…” z wyborem co kwadrans), lokalizacja (domyślnie globalna), kategoria (posortowana wg użycia), „Prowadzący muzykę (opcjonalnie)” (domyślnie zalogowany). Ta sama data + lokalizacja + godzina blokuje zapis.

**Nazwa nabożeństwa** (`services.title`) jest nieobowiązkowa. W pustym formularzu to tylko mały przycisk „Dodaj nazwę”; z propozycji z kalendarza jest od razu wpisana, bez nazwy obozu, która i tak stoi obok. Spotkanie dodane ręcznie, które jest w kalendarzu, dostaje nazwę samo. Nagłówkiem jest nazwa, a bez niej kategoria (`nameOf`); kategoria stoi obok nazwy, chyba że nazwa już ją mówi (`kindOf`).

### 5.3a Wydarzenie (`/event/:key`)

- Nabożeństwa obozu albo konferencji po kolei, pod nimi propozycje z kalendarza, których nikt jeszcze nie przyjął.
- „Śpiewane pieśni”: wszystko, co śpiewano na tym wydarzeniu, najpierw pieśni śpiewane kilka razy, z dniem tygodnia.

### 5.4 Prowadzenie nabożeństwa (`/live/:id`)

- Nabożeństwo z obozu lub konferencji ma chip z nazwą wydarzenia, który je otwiera. Przy pieśni w wynikach szukania i w zaplanowanych widać „Śpiewana tu 28.12”, jeśli była już na innym nabożeństwie tego wydarzenia.

- Ekran nie gaśnie (Wake Lock). Strzałki lub swipe w poziomie przełączają między nabożeństwami, jeśli weszliśmy z listy.
- Ołówek → edycja nabożeństwa (te same pola co przy tworzeniu) i „Usuń nabożeństwo”.
- **Notatki** — tap otwiera pełnoekranowy edytor. Autozapis (po 2,5 s bez pisania, najrzadziej co 10 s w trakcie, ponawianie, zapis przy zamknięciu/ukryciu aplikacji). Myślnik i „1.” na początku wiersza robią listę, „B” pogrubia; nic więcej. W bazie leży zwykły tekst (`- `, `1. `, `**…**`), a `src/lib/notesFormat.ts` zamienia go na HTML w edytorze i w podglądzie. Szkic trzymany lokalnie w `ss-notes-draft:<id>` i przywracany, jeśli nie trafił do bazy.
- **„Dodaj pieśń: tytuł, wers lub numer”** — do 6 wyników: numer, tytuł, znane wersy (od razu, z telefonu), a na końcu tekst pieśni (`search_lyrics` w bazie: słowa w tej samej kolejności, najwyżej trzy inne między nimi). Dotknięcie pola przesuwa je na szczyt ekranu. Zakładka = zaplanuj, ✓ = zaśpiewana, tap = SongOverlay.
- Wiersz pieśni: zbiór z numerem, tonacja, tytuł. Po prawej najwyżej jeden przycisk.
- **„Zaplanowane”** — przeciąganie (przytrzymanie 400 ms na dotyku), ✓ przenosi do zaśpiewanych.
- **„Usuń z listy…”** — zamienia przyciski po prawej na ✗ w obu listach, „Gotowe” kończy. Osobny tryb, bo ✗ obok ✓ łatwo było trafić przez pomyłkę.
- **„Zaśpiewane”** — najnowsze na górze, z możliwością przeciągania.
- Oznaczenie zaplanowanej pieśni jako zaśpiewanej **zmienia status** tego samego wiersza (bez duplikatu). Ponowne oznaczenie zaśpiewanej pyta „Dodaj mimo to”.

### 5.5 Moderacja tagów (`/moderation`)

- Kolejka: `song_tags` z `source = 'user'` lub `pending_removal = true`, pogrupowana po pieśniach.
- Dodanie: ✓ → `source = 'confirmed'`, ✗ → usunięcie wiersza.
- Usunięcie: ✓ → usunięcie wiersza, ↺ „Przywróć” → `pending_removal = false`.
- Każdą zmianę zatwierdza się osobno, celowo bez przycisku „wszystko”. Dostęp ma każdy zalogowany.
- Zmian proponowanych przez AI tu nie ma, mają własny ekran.

### 5.5a Propozycje AI (`/tag-proposals`)

- Wejście z pulpitu i z Ustawień, widoczne tylko, gdy coś czeka.
- Karta pieśni: zbiór, numer, tytuł, autor, obecne tagi i propozycje, każda z powodem. Wszystko jest wstępnie zaznaczone; dotknięcie odznacza, a przycisk mówi, co się stanie („Zatwierdź 3, odrzuć 1”).
- Pasek tagów zawęża przegląd do jednego tagu, wtedy decyzja dotyczy tylko jego. Hurtem można zatwierdzić tylko propozycje wybranego tagu, nigdy całą kolejkę naraz. Ostatnią decyzję można cofnąć.
- Do czasu decyzji propozycje działają w filtrach, a w podglądzie pieśni mają kolor AI.

### 5.6 SongOverlay

- Zdjęcie autora (tap = pełny ekran), zbiór, numer, tytuł, autor, tonacja.
- „Poprzednia” i „Następna” na pasku pod treścią, po liście, z której otwarto pieśń; zamknięcie: Esc, tło, przeciągnięcie w dół albo zmiana ekranu.
- Karta nabożeństwa („Najbliższe nabożeństwo” / „Nabożeństwo”) z przyciskami „Zaplanuj” i „Zaśpiewana”; przy kilku nadchodzących — „Wybierz nabożeństwo”.
- Dotknięcie tagu pokazuje jego opis, a przy propozycji AI także powód i przyciski „Odrzuć” i „Zatwierdź”.
- **„Edytuj tagi”**: dodanie tworzy tag `source = 'user'`; usunięcie tagu `user` kasuje go od razu; usunięcie tagu `confirmed`/`ai` tylko zgłasza `pending_removal` (przekreślony, do moderacji). Kategorie tylko do odczytu trzęsą się przy tapnięciu.
- **„Wersy do szukania”** (przycisk widzi tylko administrator): pierwszy wers refrenu po polsku i norwesku oraz początek pieśni, jeśli jest inny niż tytuł. Poza tym arkuszem widać je tylko w wynikach szukania.
- **„Otwórz w Song Treasures”** — link `https://songtreasures.app/songs/<zbiór>/<numer>`.
- **„Historia śpiewania”** — do 20 ostatnich zaśpiewań (w globalnej lokalizacji); tap otwiera to nabożeństwo.
- Ekran nie gaśnie, gdy overlay jest otwarty.

### 5.7 Ustawienia (`/settings`)

**Zakładka „Zarządzanie”:**
- Wejście do „Panelu moderacji” z licznikiem.
- Tylko administrator widzi wejścia „Użytkownicy” i „Refreny” oraz kopie zapasowe.
- **„Słowniki danych”** — dodawanie, zmiana nazwy i usuwanie: lokalizacje, kategorie nabożeństw, prowadzący muzykę, tagi. Zbiory pieśni i kategorie tagów tylko do odczytu. Usunięcie zawsze pyta i mówi, ilu pieśni lub nabożeństw dotyczy; lokalizacji i kategorii w użyciu nie da się usunąć.
- „Twoje konto”: sposoby logowania i wejście „Asystenci AI” (§5.10).
- „Echo melodii” — mini-gra „powtórz, co słyszysz” (rekord w `ss-echo-best`).
- „Wyloguj się”.

**Zakładka „Preferencje”:**
- „Wygląd” — Jasny / Ciemny (`localStorage['ss-theme']`, domyślnie ciemny).
- „Globalny filtr lokalizacji” — Wszystkie lub jedna lokalizacja.
- „Wersja N” — numer z pierwszego wpisu w `src/lib/changelog.ts`; tapnięcie otwiera listę zmian z datami (niezwiązana z wykrywaniem aktualizacji).

### 5.7a Refreny (`/choruses`, tylko administrator)

Szybkie dopisywanie refrenów do szukania. Szuka po nich cały zespół, ale samych porządków nie widzi.

- Jedna pieśń na ekranie, od najczęściej śpiewanych; w nagłówku, ile zostało. Na liście są pieśni bez refrenu w `song_lines` i z `needs_chorus = true`.
- Karta pieśni, „Otwórz w Song Treasures”, pola na refren po polsku i norwesku. Wystarczy jedno. Z wklejonej zwrotki zostaje pierwszy wers.
- „Zapisz i dalej”, „Nie trzeba” (bez refrenu albo refren zaczyna się jak tytuł) i „Później” (na koniec listy, `ss-chorus-skipped`). Każdą decyzję można cofnąć.

### 5.8 Logowanie (`/login`)

- Bez zgody administratora nikt nie wejdzie. Administrator tworzy osobę w Ustawieniach → Użytkownicy i wysyła jej jednorazowy link (`/#/invite/…`, 7 dni). Ten sam link odzyskuje utracony dostęp.
- „Poproś o dostęp”: ktoś podaje imię i wybiera sposób logowania, a administrator dostaje w Telegramie przyciski „Zaakceptuj” i „Odrzuć” (to samo w Ustawieniach → Użytkownicy). Do decyzji konto niczego nie otwiera; po akceptacji urządzenie wchodzi samo. Najwyżej 10 próśb naraz, po 30 dniach wygasają.
- Dwa sposoby: **klucz dostępu** (Face ID, odcisk palca, PIN), **Telegram** (potwierdzenie w bocie z numerem widocznym na ekranie). Telegram pokazuje się tylko, gdy jest skonfigurowany na serwerze.
- Dostęp z góry: administrator wpisuje przy osobie jej nazwę z Telegrama (np. `@jankowalski`) i nie wysyła zaproszenia. Pierwsze logowanie z tego konta Telegram wiąże je na stałe po identyfikatorze, a nazwa znika.
- Własne sposoby logowania: Ustawienia → Twoje konto. Ostatniego nie da się usunąć.

### 5.9 Użytkownicy (`/users`, tylko administrator)

Zapraszanie, edycja (nazwa, nazwa w Telegramie, prowadzący), nowe zaproszenie, wylogowanie urządzeń, blokada (działa natychmiast) i usunięcie. Własnego konta administrator nie zablokuje ani nie usunie. Wylogowanie i blokada odcinają też asystentów AI tej osoby.

### 5.10 Asystenci AI (MCP)

Każdy użytkownik może połączyć dowolny program z obsługą MCP. Nic nie zależy od konkretnego asystenta: standard jest otwarty, a serwer obsługuje wersję 2026-07-28 i starsze.

**Połączenie:** w programie podaje się adres `…/mcp`. Program odsyła do Song Steward, osoba loguje się jak zwykle i widzi ekran zgody (`/connect`): jaki program, na czyim koncie, co będzie mógł i kto dostanie dostęp.

**Narzędzia** (`server/mcp.ts`). Nazwy prowadzących, miejsc, tagów i pieśni podaje się słowami, „ja” to zalogowana osoba.

| Narzędzie | Co robi |
|---|---|
| `get_overview` | Kim jest pytający, dzisiejsza data, wszystkie nazwy do filtrów, braki w danych |
| `search_songs` | Szukanie i ranking; `leader` + `not_led_by` porównuje dwie osoby |
| `get_song` | Pieśń i pełna historia |
| `list_services` | Nabożeństwa z pieśniami, bez notatek, oraz spotkania z kalendarza, których nikt jeszcze nie założył |
| `get_statistics` | Liczby w podziale na prowadzącego, miejsce, czas, tag, tonację, kolejność i inne |
| `export_songs_sung` | Surowe wiersze do własnych wykresów i pulpitów |
| `plan_song` | Dodaje pieśń do planu najbliższego nabożeństwa; gdy jest dopiero w kalendarzu, najpierw je zakłada |
| `create_service` | Zakłada nadchodzące nabożeństwo, którego nie ma w kalendarzu |

- Prowadzący jest zapisany przy nabożeństwie, więc „pieśni, które podaje X” to pieśni z nabożeństw prowadzonych przez X.
- `plan_song` bez wskazania bierze najbliższe nabożeństwo w miejscu, w którym ta osoba ostatnio najczęściej prowadzi. Nie zgaduje: gdy pasuje kilka pieśni albo najbliższe prowadzi ktoś inny, a później jest własne, nic nie zapisuje i zwraca możliwości. Propozycje z kalendarza dobiera ten sam kod co w aplikacji (`src/lib/suggestions.ts`).
- Poza MCP zostają: notatki, wersy z `song_lines` (służą tylko do szukania), zmiany w tagach, porządki, usuwanie, konta i kopie.

**Dostępy i dziennik** (`/connections`): lista własnych asystentów, odcięcie jednego albo wszystkich (działa od razu) i historia każdego: kiedy, jakie narzędzie, o co pytał i co dostał. Historia zostaje po odcięciu, przez rok. Administrator ma też zakładkę „Cały zespół” z dostępami i dziennikiem wszystkich. Te same wpisy są w logach serwera (`docker compose logs web | grep '\[mcp\]'`).

---

## 6. Mobile / PWA

- Instalacja na iOS: Safari → Udostępnij → Dodaj do ekranu głównego
- `viewport-fit=cover` + `env(safe-area-inset-*)`, minimalny cel dotyku 48 px
- `touch-action: manipulation`, brak podświetlenia tapnięcia
- Motyw jasny i ciemny wszędzie; animacje tylko „wprowadzają” element (z `prefers-reduced-motion`)
- **Wake Lock** — na ekranie Live i przy otwartym SongOverlay
- **Bez zasięgu** otwiera się cała aplikacja, śpiewnik, tagi, nabożeństwa i trzy najbliższe zestawy:
  - pliki aplikacji trzyma `src/sw.js`, osobny komplet dla każdej wersji,
  - dane trzyma `src/lib/offline.ts` w IndexedDB przez 14 dni; znikają przy wylogowaniu; po zmianie kształtu zapytania trzeba podnieść `buster`,
  - zapisy pieśni zrobione bez zasięgu wysyłają się po jego powrocie, ale tylko jeśli nikt nie zamknie aplikacji.
- **Nowa wersja:** build zapisuje `version.json` z `buildId`; aplikacja sprawdza go przy starcie i powrocie. Otwiera się zawsze to, co jest w telefonie, a nowa wersja pobiera się w tle. Gdy jest gotowa, widać baner „Dostępna nowa wersja” z przyciskiem „Odśwież”; bez niego włączy się przy następnym otwarciu

---

## 7. Konfiguracja środowiska

Zmienne środowiskowe serwera opisuje `server/config.ts`. Na serwerze domowym leżą w `~/song-steward/.env`, nigdy w repozytorium. Aplikacja w przeglądarce nie potrzebuje żadnych.

Testy aplikacji bez bazy: `npm run test:app`. Wszystkie: `npm test`.

Lokalnie: `docker compose -f tests/docker-compose.yml up -d`, `npm run migrate`, `npm run server` i `npm run dev`.

---

## 8. Import danych

Dane pieśni z SongTreasures. Pliki surowe i skrypty w `data/` (gitignore).

| Skrót | Nazwa | Liczba pieśni |
|-------|-------|--------------|
| DP  | Drogi Pańskie             | ~471 |
| KM  | Kwiat Migdałowy           | ~445 |
| SOS | Sing Our Songs            | ~52  |
| NKM | Kwiat Migdałowy - dodatek | ~10  |
| NDP | Drogi Pańskie - dodatek   | ~6   |

**Łącznie: 984 pieśni** (stan: maj 2026)

```bash
node data/import-songs.mjs    # kolekcje i pieśni
node data/import-authors.mjs  # autorzy i zdjęcia
node data/import-keys.mjs     # tonacje (original_key, minor)
```

---

## 9. Backup, migracje i deployment

**Backup:** co noc i przed każdą nową wersją, 30 dni wstecz, w `~/song-steward/backups` na serwerze. Nocna kopia trafia też na Dysk Google, zaszyfrowana kluczem publicznym `age` (7 dni, 4 niedziele, 12 miesięcy). Ustawienia → Kopie zapasowe (administrator) pokazują udane kopie i otwierają je na Dysku; o nieudanej przychodzi wiadomość w Telegramie.

**Migracje:** nowy plik w `db/migrations/`, tylko addytywny. Uruchamia się sam przed startem nowej wersji, w jednej transakcji.

**Deployment:** `git push origin main` → GitHub Actions (testy, obraz) → serwer pobiera obraz w ciągu dwóch minut. Szczegóły: `deploy/README.md`, proces: `CLAUDE.md`.

---

## 10. Bezpieczeństwo

- Cała aplikacja za logowaniem, tylko dla zaproszonych. Sesja to ciasteczko `HttpOnly`, w bazie leży tylko jego skrót.
- Każdy zalogowany może wszystko w danych (także moderację i słowniki); kontami zarządza tylko administrator.
- Z internetu widać wyłącznie `web`. PostgREST i baza stoją w sieci bez wyjścia na świat; przeglądarka nie dostaje żadnego klucza do bazy.
- **RLS włączone** na wszystkich tabelach `public`; schemat `auth` jest niedostępny dla roli `authenticated`.
- **MCP:** program dostaje własne klucze (dostęp na godzinę, odświeżanie jednorazowe, 180 dni bez użycia), nigdy sesję ani hasło. Otwierają tylko `/mcp`. Ponowne użycie starego klucza odcina cały dostęp. Narzędzia działają w roli `authenticated`, a te do czytania w transakcji tylko do odczytu. Wpis w dzienniku powstaje przed wykonaniem, więc bez niego narzędzie nie rusza.
- Opis programu (Client ID Metadata Document) serwer pobiera dopiero dla zalogowanej osoby, tylko z publicznych adresów, bez przekierowań.

---

## 11. Przyszłe funkcje

Pełna lista pomysłów: **`TODO.md`**.
