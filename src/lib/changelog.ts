// Co się zmieniło w aplikacji, najnowsze na górze. Pierwszy wpis to numer wersji w Ustawieniach.
// Pisz dla prowadzących, nie dla programistów: co mogą teraz zrobić albo co wygląda inaczej.

export interface Release {
  version: string
  /** RRRR-MM-DD */
  date: string
  changes: string[]
}

export const RELEASES: Release[] = [
  {
    version: '2.6',
    date: '2026-12-31',
    changes: [
      'Notatki do nabożeństwa: myślnik na początku wiersza robi punkt, „1.” robi listę numerowaną, a przycisk B pogrubia.',
      'Dodawanie pieśni do nabożeństwa szuka też w tekstach pieśni. Najpierw pokazuje numer, potem tytuł, a na końcu tekst.',
      'Po dotknięciu pola „Dodaj pieśń” ekran przesuwa się tak, że pole jest na samej górze.',
      'Nabożeństwo przechodzi do „Ostatnio odbyte” po 3 godzinach od rozpoczęcia, a nie dopiero następnego dnia.',
      'Nie da się już jednym przyciskiem zatwierdzić wszystkich zmian w tagach, ani w moderacji, ani w propozycjach AI.',
      'Zniknęło okienko Premium. Gra „Echo melodii” została i ma własny przycisk w Ustawieniach.',
      'Po dotknięciu numeru wersji widać tę listę zmian.',
    ],
  },
  {
    version: '2.5',
    date: '2026-12-29',
    changes: [
      'Pieśni można szukać także po norweskim początku i po refrenie.',
      'Propozycje nabożeństw z kalendarza zboru na pulpicie i na liście nabożeństw.',
      'Nabożeństwo może mieć własną nazwę, a obozy i konferencje mają wspólny ekran z zaśpiewanymi pieśniami.',
      'Asystent AI może sprawdzać statystyki i planować pieśni, jeśli dasz mu dostęp w Ustawieniach.',
    ],
  },
  {
    version: '2.4',
    date: '2026-12-28',
    changes: [
      'Nowy wygląd „Nocny granat”, jasny i ciemny.',
      'Logowanie przez Face ID, odcisk palca albo Telegram.',
      'Śpiewnik i najbliższe nabożeństwa widać też bez zasięgu.',
      'Na ekranie nabożeństwa można cofnąć ostatnią zmianę.',
      'Opisy tagów oraz propozycje tagów od AI z osobnym ekranem do przeglądu.',
    ],
  },
  {
    version: '2.3',
    date: '2026-09-12',
    changes: [
      'Lista pieśni układa się też od najdawniej i od najczęściej śpiewanych.',
      'W polu szukania można wpisać nazwę tagu.',
    ],
  },
  {
    version: '2.2',
    date: '2026-08-04',
    changes: [
      'Nabożeństwa mają godzinę rozpoczęcia.',
      'Pasek „Ostatnio odbyte” na pulpicie.',
      'Notatki otwierają się na cały ekran i zapisują się same.',
    ],
  },
  {
    version: '2.1',
    date: '2026-07-11',
    changes: [
      'Pieśni zaplanowane i zaśpiewane dzisiaj są oznaczone na liście.',
      'Przy dodawaniu pieśni można wybrać nabożeństwo.',
      'Przycisk „Otwórz w Song Treasures” przy pieśni.',
    ],
  },
]

export const APP_VERSION = RELEASES[0].version
