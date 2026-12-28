# Song Steward — Przyszłe funkcje

## Pieśni

- **Pieśni na zakończenie** — Tag „🎯 Zakończenie" już istnieje, ale nie ma go żadna pieśń. Przejść przez pieśni i zaznaczyć te, które pasują na koniec nabożeństwa. Cel: jednym filtrem dostać kandydatów na ostatnią pieśń.
- **Pieśni o uświęceniu** — Tag „Przemiana, uświęcenie" już istnieje (9 pieśni w grudniu 2026). Uzupełnić go w pozostałych pieśniach o tej tematyce, zamiast zakładać drugi.
- **„Ponowne przyjście" i „Przyjście Jezusa"** — Sprawdzone w grudniu 2026: 21 i 29 pieśni, z tego 13 wspólnych. Pierwszy należy do zamkniętej kategorii „Tagi SSF" (ze śpiewnika), drugi jest własny. Nie kasować, tylko rozróżnić opisem.
- **Tag "Krótka" — otagowanie pieśni** — Dodać tag "Krótka" do kategorii 🎤 Charakter, a następnie przejść przez kolekcje (szczególnie DP) i otagować krótkie pieśni. Cel: szybkie znalezienie czegoś krótkiego w trakcie świadectw lub na koniec nabożeństwa — wystarczy wyfiltrować "Krótka" + "Żywa melodia" w wyszukiwarce.
- **Tekst z akordami** — Widok pieśni powinien mieć tekst z akordami po prawej stronie z przewijaniem. Na razie nie mamy tekstów w bazie, więc odkładamy na później.
- **Podobne pieśni** — Na stronie danej pieśni wyświetlać listę podobnych pieśni na podstawie wspólnych tagów/znaczników. Cel: lider uwielbienia może łatwo znaleźć pieśni o podobnym charakterze lub tematyce bez potrzeby ręcznego przeszukiwania bazy.
- **Posłuchaj melodii** — Przycisk w SongOverlay otwierający nagranie pieśni. Do rozważenia: link do SongTreasures (mamy `author_id` — sprawdzić czy ST udostępnia stabilne URL-e do nagrań) lub ręcznie dodawany URL (`recording_url` w tabeli `songs`). Cel: lider może odświeżyć melodię przed lub w trakcie nabożeństwa bez opuszczania aplikacji.
- **Pasujące akordy** — Obok tonacji pieśni pokazywać nie tylko aktualną tonację, ale też zestaw pasujących akordów (np. dla C-dur: C, Dm, Em, F, G, Am). Ułatwia szybkie granie bez potrzeby pamiętania teorii muzyki.
- **Akordy używane w pieśni** — Ręcznie wprowadzane akordy faktycznie występujące w danej pieśni (np. "G, Em, C, D"), wyświetlane w SongOverlay obok tonacji. Różni się od "Pasujących akordów" — tu chodzi o konkretną progresję tej pieśni, nie o pełną skalę. Wymaga nowego pola `chords TEXT` w tabeli `songs`.
- **Tempo i styl gry** — Dwa nowe pola na pieśni: `bpm INTEGER` (tempo metronomu) oraz `play_style TEXT` z dwiema wartościami: "swing" lub "straight". Wprowadzane ręcznie, wyświetlane w SongOverlay obok tonacji. Cel: lider widzi jednym rzutem oka charakter wykonania i może dbać o spójność zestawu.
- **Detekcja tempa na żywo** — Aplikacja nasłuchuje przez mikrofon i wykrywa aktualne BPM granej pieśni w czasie rzeczywistym. Porównuje je z docelowym BPM zapisanym dla pieśni i pokazuje czy gramy za szybko, za wolno czy w dobrym tempie. Wymaga Web Audio API + algorytmu detekcji rytmu (np. beat detection przez analizę energii częstotliwości).
- **Tryb wykonania (śpiewania) pieśni** — Osobny, pełnoekranowy tryb prezentacji pojedynczej pieśni do faktycznego śpiewania/prowadzenia na scenie: duży, czytelny tekst pieśni z przewijaniem, dobrze widoczny w półmroku. Wymaga tekstów pieśni w bazie (nowe pole `lyrics TEXT` w `songs` lub osobna tabela wersów). Powiązane z „Tekst z akordami" — najpierw trzeba pozyskać teksty. Cel: prowadzący i zespół widzą słowa w trakcie wykonania bez sięgania po inne źródło.

## Wyszukiwanie

- **Opisy tagów w aplikacji** — Pokazać opis tagu w edytorze tagów i przy pieśni oraz pozwolić go edytować (pole `tags.description` już jest, dziś puste dla wszystkich 90 tagów). Opis ma mówić, kiedy użyć tagu i kiedy nie, bo na nim będą się opierać propozycje AI.
- **Oznaczenie na liście pieśni: śpiewana kiedykolwiek w tej lokalizacji** — Na liście wszystkich pieśni pokazywać, które pieśni były już kiedykolwiek zaśpiewane w wybranej lokalizacji (wg globalnego filtra lokalizacji), a które nigdy. Cel: szybkie wybieranie pieśni jeszcze nieśpiewanych w danym zborze. Uwaga: różni się od dzisiejszego oznaczenia „zaśpiewane dziś" — tu chodzi o całą historię lokalizacji, nie o bieżące nabożeństwo.

## Nabożeństwa

- **Filtry statystyk (prowadzący, w tym „bez prowadzącego")** — Dziś statystyki (pulpit „Najczęściej śpiewane", sortowanie „Dawno"/„Często" na ekranie Pieśni) zawężają się tylko globalną lokalizacją; dawne filtry w Ustawieniach zostały usunięte. RPC `get_top_sung` / `get_never_sung` przyjmują `p_leader_id`, ale `NULL` znaczy „nie filtruj", więc nie da się nim wyrazić „tylko nabożeństwa bez prowadzącego" (`worship_leader_id IS NULL`) — wymagałoby to np. parametru `p_leader_unassigned BOOLEAN`.
- **Częstotliwość pieśni przy planowaniu** — Podczas wybierania pieśni na nabożeństwo wyświetlać informację o tym, jak często dana pieśń była śpiewana w ostatnim czasie (np. ile razy w ciągu ostatnich 30/90 dni). Cel: lider uwielbienia widzi częstotliwość użycia każdej pieśni i może świadomie unikać powtarzania tych samych pieśni za często.
- **Kolory/ikonki częstotliwości śpiewania** — Rozwinięcie powyższego: wizualnie oznaczać częstotliwość śpiewania pieśni za pomocą kolorów lub ikonek (np. cztery poziomy: nieśpiewana, rzadko, średnio, bardzo często). Dzięki temu lider uwielbienia jednym rzutem oka ocenia, które pieśni są „świeże", a które były ostatnio nadużywane.

## Pomysły: AI i integracje

- **Nasłuch w trakcie nabożeństwa** — Przycisk „Słuchaj" na ekranie nabożeństwa: mowa zamienia się na tekst, a aplikacja proponuje około 5 pasujących pieśni z uzasadnieniem. Najpierw mały test na 10 minutach prawdziwego nagrania. Dźwięku nie zapisywać, tekst kasować po nabożeństwie, uprzedzać zebranych. Na iPhonie ekran musi być włączony.
- **Tagi proponowane przez AI** — AI czyta opis tagu i treść pieśni, a potem proponuje dodanie albo usunięcie tagu. Propozycje mają źródło `ai` (fioletowe) i trafiają do moderacji, nigdy od razu do pieśni.
- **Streszczenie i motywy pieśni** — Przy każdej pieśni krótki opis własnymi słowami, o czym jest. Bez przechowywania tekstów, które są chronione prawem autorskim. Podstawa dla nasłuchu, podobnych pieśni i szukania znaczeniem.
- **Szukanie znaczeniem** — Wpisujesz „coś o wierności w małych rzeczach" i dostajesz pieśni o tym, nawet jeśli tych słów nie ma w tytule.
- **Propozycja zestawu** — Z tematu nabożeństwa: pieśń na rozpoczęcie, środek i zakończenie, z pominięciem ostatnio śpiewanych i z płynnym przejściem tonacji.
- **Telegram przed nabożeństwem** — Bot już działa przy logowaniu. Dzień wcześniej mógłby wysłać prowadzącemu listę zaplanowanych pieśni z numerami i tonacjami albo przypomnieć, że zestaw jest pusty.
- **Telegram po nabożeństwie** — „Zostały 3 zaplanowane pieśni. Były śpiewane?" z przyciskami. W grudniu 2026 w bazie wisiały 93 pieśni ze statusem „zaplanowana", a od nich zależą statystyki.
- **Wyślij zestaw** — Jednym przyciskiem lista pieśni (numer, tytuł, tonacja) do zespołu przez systemowe „Udostępnij".
- **Kalendarz** — Prywatny link iCal z nabożeństwami i zaplanowanymi pieśniami, widoczny w kalendarzu telefonu.
- **Znaczniki w SongTreasures** — Te same tagi są przy pieśniach w SongTreasures. Zapytać twórców o eksport albo oficjalne API, żeby nie utrzymywać ich w dwóch miejscach.

## Inne

- **Wersja aplikacji w Ustawieniach** — Ustawienia → Preferencje pokazują na sztywno `v2.0`, niezwiązane z buildem. Build ma już własny identyfikator (`__BUILD_ID__` / `version.json`, używany przez baner „Dostępna nowa wersja") — można go pokazać (np. data builda albo hash commita z GitHub Actions) albo usunąć wiersz.
- **Nauka na pamięć** — Tryb quizu do uczenia się numerów i tytułów pieśni na pamięć (np. "Jaki numer to *Zbawienie z Pana*?" lub "Jak się nazywa DP 47?")
- **Lepsze statystyki** — Osobna strona ze szczegółowymi statystykami śpiewanych pieśni (kliknięcie w „Najczęściej śpiewane" na pulpicie otwiera stronę). Przy okazji: sortowanie „Dawno"/„Często" na ekranie Pieśni liczy dziś statystyki na telefonie — zgodnie z zasadami projektu powinno przejść do funkcji SQL.
- **Konflikty edycji notatek** — Obsługa sytuacji gdy Aksel i Edwin jednocześnie edytują notatkę przy nabożeństwie

## Jakość kodu / techniczne

- **Testy aplikacji** — Serwer ma testy (`tests/`), a sama aplikacja żadnych. Filtrowanie po tagach AND/NOT, wyszukiwarka, statystyki i kolejność pieśni są podatne na ciche regresje. Wyciągnąć czystą logikę do `lib/` i testować bez renderowania Reacta.

- **Walidacja mutacji** — Zod jest w stacku (`schemas.ts`). Kluczowe mutacje (tworzenie nabożeństwa, dodawanie pieśni do nabożeństwa, tagi) mogą skorzystać z walidacji przed wysłaniem do bazy — szczególnie pola NOT NULL i wartości enum `status`.
