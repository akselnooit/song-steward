# CLAUDE.md — Song Steward

> Wklej ten plik do **korzenia repozytorium** nowego brancha. Claude Code czyta go automatycznie i traktuje jako stałe instrukcje projektu.

## Co budujemy
Przebudowa aplikacji **Song Steward** — mobilna PWA dla prowadzących uwielbienie. Mobile-first, używana jedną ręką na scenie, często w półmroku. Cała aplikacja za logowaniem (klucz/Face ID albo Telegram; nowe konta zaprasza lub zatwierdza administrator). Jedna wspólna przestrzeń danych dla zespołu. **UI po polsku.**

## Stack (ustalony — trzymaj się go)
- **Vite + React + TypeScript**
- **Tailwind CSS** (tokeny designu jako zmienne CSS — patrz `design_handoff_song_steward/`)
- **Własny serwer** (`server/`, Node + Hono): logowanie, użytkownicy, pliki strony. Uruchamia pliki `.ts` bez kompilacji
- **PostgreSQL 18 + PostgREST** za tym serwerem; zapytania z aplikacji przez `@supabase/postgrest-js` (`src/lib/db.ts`)
- **TanStack Query** (cache + optymistyczne UI)
- **react-router-dom** z **`createHashRouter`** (linki zaproszeń mają klucz po `#`, dzięki czemu nie trafia do logów)
- **zod** (walidacja wejść)
- Ikony: **lucide-react**
- Hosting: **serwer domowy** (Docker + Tailscale Funnel, `deploy/README.md`). GitHub buduje obraz z `main`, serwer sam go pobiera. Repo jest publiczne: żadnych sekretów, adresów e-mail ani self-hosted runnera

## Źródło designu — ZAWSZE konsultuj
Folder **`design_handoff_song_steward/`** to kompletna specyfikacja designu:
- `README.md` — pełny opis ekranów, wzorców, tokenów, modelu danych, kolejności prac.
- `reference/Song Steward.html` — **żywy prototyp**; otwórz w przeglądarce, by zobaczyć docelowy wygląd i zachowanie.
- `reference/styles.css` — pierwotne tokeny. Od 2026-12-28 **źródłem prawdy jest `src/index.css`** (paleta „Nocny granat"), a układ ekranów opisuje `song-steward-app-spec.md`.

Implementuj UI **wiernie** (hi-fi). Zachowuj polskie copy dosłownie. Pliki w `reference/` to referencja — **odtwórz** je w docelowym stacku, nie kopiuj HTML 1:1.

## Zasady, których pilnuj
1. **Kolory źródeł tagów są STAŁE** (niezależne od motywu/akcentu): `confirmed`=niebieski, `user`=bursztynowy, `ai`=fioletowy. Nie zmieniaj.
2. **Oba motywy** (jasny/ciemny) wszędzie. Motyw w `localStorage['ss-theme']` + `data-theme` na root. Element jest widoczny bez animacji — animacja tylko „wprowadza" (działa z `prefers-reduced-motion`).
3. **Tag pill:** tap = include, long-press ~500 ms / prawy przycisk = exclude (ruch >8px anuluje). Jeden wspólny hook.
4. **Filtrowanie po tagach:** AND dla include, NOT dla exclude.
5. **Optymistyczne UI** dla wszystkich mutacji (TanStack Query).
6. **Min. hit target 48px.** Respektuj `env(safe-area-inset-*)`.
7. **Chip lokalizacji:** nieaktywny = ikona, aktywny = chip z nazwą; brak „×"; tap → Ustawienia → Preferencje. Jedno źródło prawdy.
8. **Ciężkie operacje (statystyki, tagi AND/NOT) jako funkcje/widoki SQL** w bazie — nie licz na telefonie.
9. **Nie ruszaj schematu produkcyjnego** poza migracjami **addytywnymi**. Włącz **RLS** (authenticated = pełny dostęp, anon = brak).
10. **Hash routing** — bez wyjątków.

## Czego NIE robić
- Nie odtwarzaj lewego „panelu sterowania" z prototypu — to tylko narzędzie prezentacji.
- Nie używaj danych z `reference/data.js` w produkcji — to przykład kształtu danych.
- Nie dodawaj ról/uprawnień granularnych — model to „zalogowany = wszystko". Jedyny wyjątek: użytkownikami zarządza tylko administrator (`auth.users.is_admin`).

## Proces developerski — OBOWIĄZKOWE

### Branching
- **`main`** — domyślna gałąź robocza **i** produkcyjna. Standardowo pracujemy i commitujemy **bezpośrednio na `main`**. Stagingu nie ma.

### Po każdej zmianie
Po wprowadzeniu zmian **zawsze pushuj od razu** (`git push origin main`), żeby GitHub Actions zbudował obraz, a serwer go pobrał (testy muszą przejść, inaczej wydania nie ma). Użytkownik chce widzieć zmiany na żywym URL bez ręcznego push.

Zmianę, którą widać w aplikacji, dopisz do `src/lib/changelog.ts`: nowy wpis na górze z kolejnym numerem (2.6 → 2.7) i datą, zwykłym językiem. Użytkownicy czytają tę listę po dotknięciu wersji w Ustawieniach.

**NIE sprawdzaj, czy GitHub Actions przeszedł i czy deploy wszedł na żywy URL.** Nie odpytuj `gh run`, nie pobieraj produkcyjnego URL-a, nie czekaj w pętli. To działa praktycznie zawsze, tylko trwa — a czekanie blokuje użytkownika. Zgłoś wyłącznie sytuację, w której **sam `git push` się nie udał**. Weryfikację działania na produkcji robi użytkownik.

### Baza i migracje
- Migracja to nowy plik `db/migrations/NNN_nazwa.sql`, zmiany **addytywne**. Serwer uruchamia ją sam przed startem nowej wersji, w jednej transakcji. Plików już wydanych nie zmieniaj.
- Przed każdą nową wersją `update.sh` robi kopię bazy, a cron co noc (`~/song-steward/backups`).
- Nowa tabela w `public`: włącz RLS i dodaj politykę `auth_full_access` jak w `002_auth.sql`. Schemat `auth` nigdy nie może być widoczny dla PostgREST-a.
- Dane produkcyjne tylko czytaj: `docker compose exec database psql -U songsteward songsteward` w `~/song-steward`. Zapis wymaga wyraźnej zgody w tej rozmowie.

### Weryfikacja zmian
Kolejność od najtańszego. Rób to, co ma sens dla danej zmiany, i **zawsze napisz wprost, czego NIE udało się sprawdzić** — nie zgłaszaj „działa", jeśli sprawdziłeś tylko kompilację.
1. `npx tsc -b` i `npm run build` — zawsze przy zmianach w kodzie.
2. `npm test` — logowanie, uprawnienia i dane na prawdziwej bazie (`tests/docker-compose.yml`, wymaga Dockera; bez niego robi to CI).
3. UI — dev server w panelu Browser. Cała apka jest za logowaniem, więc bez zalogowanej sesji widać tylko ekran logowania.
4. **Rzadko, tylko przy ważnych zmianach UI:** tymczasowa trasa poza `ProtectedRoute` (np. `/#/dev/nazwa`), która renderuje sam komponent na danych przykładowych — wtedy da się go obejrzeć i przeklikać bez logowania i bez dotykania produkcyjnych danych. Nie jest to domyślny tryb pracy: zakładaj taką trasę tylko wtedy, gdy zmiana jest istotna i inaczej nie do sprawdzenia, i **usuń ją po weryfikacji**, jeszcze przed pushem (chyba że użytkownik zdecyduje inaczej).

**Nigdy nie loguj się na konto użytkownika** i nie proś o link z zaproszenia. Jeśli użytkownik zalogował sesję w panelu podglądu: czytaj i klikaj swobodnie, ale **nie twórz, nie zmieniaj i nie usuwaj danych produkcyjnych** bez wyraźnej zgody w tej rozmowie — to jedna wspólna baza zespołu, nie piaskownica.

## Komendy
- `npm run dev` — serwer deweloperski
- `npm run build` — build produkcyjny
- `npm run preview` — podgląd buildu
- `npm run server` — serwer logowania i danych (zmienne środowiskowe: `server/config.ts`)
- `npm test` — testy serwera
