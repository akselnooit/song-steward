# Serwer

Jedna maszyna z Dockerem, pięć kontenerów:

```
telefon ── https://song-steward.<tailnet>.ts.net ── Tailscale Funnel (address) ── web ─┬─ rest (PostgREST) ─┐
                                                                                      └── database ────────┘
GitHub ── buduje ──> ghcr.io/akselnooit/song-steward <── co dwie minuty ── serwer
```

- `web`: strona, logowanie, użytkownicy. Jedyne wejście z internetu.
- `rest`: zapytania o pieśni i nabożeństwa; przyjmuje tylko tokeny podpisane przez `web`.
- `migrate`: przed startem nowej wersji uruchamia brakujące pliki z `db/migrations` i kończy pracę.

Folder na serwerze to `~/song-steward`, czyli kopia tego folderu plus `.env` z hasłami i `backups/`.
Wydanie podmienia tylko obraz. Zmianę plików z tego folderu trzeba skopiować na serwer ręcznie.

## Pierwsza instalacja

```bash
./setup.sh https://song-steward.<tailnet>.ts.net
docker compose up -d database migrate rest
./connect-address.sh          # wypisuje link do zatwierdzenia w Tailscale; potem samo uruchamia stronę
docker compose exec web node server/invite.ts "Imię Nazwisko"   # pierwszy administrator
```

W panelu Tailscale wyłącz dla tej maszyny wygasanie klucza, inaczej aplikacja zniknie po pół roku.

```cron
*/2 * * * * $HOME/song-steward/update.sh >> $HOME/song-steward/update.log 2>&1
50 3 * * * $HOME/song-steward/backup.sh >> $HOME/song-steward/backup.log 2>&1
```

## Sekrety

`./set-secret.sh telegram`, `./set-secret.sh google`, `./set-secret.sh supabase`. Wpisuje je właściciel, nigdy przez czat.

## Kalendarz zboru

Aurora na tym samym serwerze wysyła spotkania na `/api/calendar`, a aplikacja pokazuje je jako propozycje nabożeństw.
Klucz wynika z `JWT_SECRET`; ta komenda go wypisuje, a w `.env` Aurory trafia do `SONG_STEWARD_CALENDAR_KEY`:

```bash
docker compose exec -T web node server/calendar-key.ts
```

Miejsce wpisane w Aurorze przy kalendarzu musi mieć taką samą nazwę jak lokalizacja w Song Steward.

## Kopie

Co noc i przed każdą nową wersją, 30 dni wstecz. Przywrócenie nadpisuje obecne dane:

```bash
docker compose stop web rest
gzip -dc backups/2027-01-31.sql.gz | docker compose exec -T database psql -v ON_ERROR_STOP=1 -1 -U songsteward songsteward
docker compose up -d
```

### Kopie na Dysku Google

Klient OAuth typu „Aplikacja internetowa” z adresem powrotnym `<PUBLIC_URL>/api/drive/callback`, `./set-secret.sh google`
i w `.env` `BACKUP_AGE_RECIPIENT=age1...` (klucz publiczny). Potem w aplikacji: Ustawienia → Kopie zapasowe → Połącz Dysk Google.
Aplikacja widzi na Dysku tylko pliki, które sama utworzyła.

Projekt w Google Cloud musi być opublikowany („W wersji produkcyjnej”), bo w trybie testowania zgoda wygasa po 7 dniach.
Do publikacji Google wymaga strony głównej (`<PUBLIC_URL>`) i polityki prywatności (`<PUBLIC_URL>/prywatnosc.html`, plik `public/prywatnosc.html`).
Gdy zmienia się to, jakie dane trzymamy lub komu je wysyłamy, popraw też tę stronę.

Odczytanie wymaga klucza prywatnego, którego na serwerze nie ma:

```bash
age -d -i klucz-prywatny.txt song-steward-2027-01-31.sql.gz.age > kopia.sql.gz   # dalej jak wyżej
```

## Nikt nie może się zalogować

`docker compose exec web node server/invite.ts "Imię Nazwisko"` wypisuje nowy link dla administratora.
