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

`./set-secret.sh telegram`, `./set-secret.sh email`, `./set-secret.sh supabase`. Wpisuje je właściciel, nigdy przez czat.

## Kopie

Co noc i przed każdą nową wersją, 30 dni wstecz. Przywrócenie nadpisuje obecne dane:

```bash
docker compose stop web rest
gzip -dc backups/2027-01-31.sql.gz | docker compose exec -T database psql -v ON_ERROR_STOP=1 -1 -U songsteward songsteward
docker compose up -d
```

## Nikt nie może się zalogować

`docker compose exec web node server/invite.ts "Imię Nazwisko"` wypisuje nowy link dla administratora.
