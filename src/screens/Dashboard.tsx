import { useState, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Settings, Filter, Plus, User, CalendarDays, CalendarRange, ArrowRight, History, BarChart2, MapPin, Sparkles } from 'lucide-react'
import { LocationChip, Waiting } from '../components/ui'
import { WaveformIcon } from '../components/WaveformIcon'
import { NewServiceSheet } from '../components/NewServiceSheet'
import { MovedNotice } from '../components/MovedNotice'
import { SuggestionCard } from '../components/SuggestionCard'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { useLocationFilter } from '../hooks/useLocationFilter'
import { useNow } from '../hooks/useNow'
import { useSongOverlay } from '../contexts/SongOverlayContext'
import { collectionClass } from '../lib/utils'
import { useEvents, useServices, useServiceSongCounts, usePendingTags, useProposalCount, useLocations, useOpenSuggestions, useTopSung } from '../lib/queries'
import { eventOf } from '../lib/events'
import { kindOf, nameOf } from '../lib/serviceName'
import { upcomingCards } from '../lib/suggestions'
import type { ChurchEvent, ServiceSuggestion, ServiceWithRefs } from '../lib/types'
import {
  compareServices, formatDatePL, formatTimePL, relativeDayPL, shortDatePL, untilDayPL,
} from '../lib/dates'

// ── helpers ─────────────────────────────────────────────────────

// „pieśń" ma tę wygodną cechę, że mianownik i dopełniacz liczby mnogiej brzmią
// tak samo („2 pieśni", „5 pieśni"), więc odrębny jest tylko przypadek 1.
const piesni = (n: number) => (n === 1 ? 'pieśń' : 'pieśni')

// ── sub-components ───────────────────────────────────────────────

// Wiersz listy „Najczęściej śpiewane": miejsce → odznaka zbioru → tytuł → licznik.
function TopRow({ rank, collectionShortName, number, title, count, onClick }: {
  rank: number; collectionShortName: string; number: number; title: string; count: number; onClick: () => void
}) {
  return (
    <div className="song-card" style={{ cursor: 'pointer', padding: '8px 2px' }} onClick={onClick}>
      <span className="rank">{rank}</span>
      <span className={`badge-col ${collectionClass(collectionShortName)}`} style={{ flexShrink: 0 }}>{collectionShortName} {number}</span>
      <div className="title" style={{ fontSize: 16, flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>
      <span className="count-x">{count}×</span>
    </div>
  )
}

// Kafelek zakończonego nabożeństwa — czyta się od góry: kiedy → co → ile.
// Lokalizację pokazujemy tylko przy wyłączonym globalnym filtrze, bo inaczej
// powtarzałaby to, co widać w chipie w nagłówku ekranu.
function PastServiceTile({ service, sung, showLocation, onClick }: {
  service: ServiceWithRefs; sung: number; showLocation: boolean; onClick: () => void
}) {
  return (
    <button className="past-tile" onClick={onClick}>
      <span className="past-when">{relativeDayPL(service.date)}</span>
      <span className="past-date t-mono">{shortDatePL(service.date)} · {formatTimePL(service.start_time)}</span>
      <span className="past-what">{nameOf(service)}</span>
      {showLocation && <span className="past-where">{service.location.name}</span>}
      <span className="past-count"><b>{sung}</b> {piesni(sung)}</span>
    </button>
  )
}

// Ostatni element paska — wejście do pełnej listy nabożeństw. Ten sam rozmiar
// i kształt co kafelki (współdzielona klasa `.past-tile`), ale przerywany obrys
// i wyśrodkowana treść: to akcja, nie zapis nabożeństwa.
function PastMoreTile({ onClick }: { onClick: () => void }) {
  return (
    <button className="past-tile past-more" onClick={onClick}
      aria-label="Zobacz wszystkie nabożeństwa">
      <span className="past-more-ico"><ArrowRight size={17} strokeWidth={1.9} /></span>
      Więcej
    </button>
  )
}

function TodayCard({ service, event, isToday, songCount, onOpen }: {
  service: ServiceWithRefs; event?: ChurchEvent; isToday: boolean; songCount: { sung: number; planned: number }; onOpen: () => void
}) {
  const kind = kindOf(service)
  return (
    <div className={`hero${isToday ? ' today' : ''}`}>
      <div className="hero-when">
        <span className={isToday ? 'today-pill' : 'soon-pill'}>{isToday ? 'DZIŚ' : untilDayPL(service.date)}</span>
        <span>{formatDatePL(service.date)}</span>
      </div>
      <div className="hero-main">
        <span className="hero-time">{formatTimePL(service.start_time)}</span>
        <span className="hero-title">{nameOf(service)}</span>
      </div>
      <div className="hero-meta">
        <span><MapPin size={15} strokeWidth={1.8} /> {service.location.name}</span>
        {kind && <span>{kind}</span>}
        {service.leader && <span><User size={15} strokeWidth={1.8} /> {service.leader.name}</span>}
        {event && <span><CalendarRange size={15} strokeWidth={1.8} /> {event.name}</span>}
      </div>
      {/* Pełny kolor i wskaźnik „na żywo" tylko dziś, żeby od razu było widać, że to teraz. */}
      <button className={`btn btn-block ${isToday ? 'btn-primary' : 'btn-ghost'}`} onClick={onOpen}>
        {isToday && <WaveformIcon size={18} />} Otwórz
      </button>
      <div className="hero-counts">
        <span><b>{songCount.planned}</b> zaplanowanych</span>
        <span><b>{songCount.sung}</b> zaśpiewanych</span>
      </div>
    </div>
  )
}

// ── Dashboard ────────────────────────────────────────────────────

export function Dashboard() {
  const navigate = useNavigate()
  const { leader } = useCurrentUser()
  const { openSong } = useSongOverlay()
  const [locationId] = useLocationFilter()
  // Otwarty arkusz nowego nabożeństwa; z propozycją jest od razu wypełniony.
  const [adding, setAdding] = useState<{ suggestion?: ServiceSuggestion } | null>(null)

  const { data: loadedServices } = useServices(locationId)
  const services = useMemo(() => loadedServices ?? [], [loadedServices])
  const { data: pendingTags = [] } = usePendingTags()
  const proposalCount = useProposalCount()
  const { data: locations = [] } = useLocations()
  const { data: loadedTop } = useTopSung(locationId)
  const topSung = useMemo(() => loadedTop ?? [], [loadedTop])

  const now = useNow()
  const today = now.date
  // Nadchodzące = od dziś włącznie, chronologicznie (data, przy remisie godzina).
  // Godzina świadomie NIE decyduje o tym, czy nabożeństwo jest „nadchodzące":
  // dzisiejsze zostaje na górze pulpitu do końca dnia, żeby po porannym
  // nabożeństwie dopisanie pieśni czy notatki było jednym tapnięciem.
  const upcoming = [...services].sort(compareServices).filter(s => s.date >= today)
  const suggestions = useOpenSuggestions()
  const events = useEvents()
  const cards = upcomingCards(upcoming, suggestions, now)

  // Zakończone = data wcześniejsza niż dziś (nabożeństwo nie ma godziny końca),
  // od najnowszego. Ograniczone do 10 — w pasku kafelków dalsze przewijanie
  // traci sens, od tego jest kafelek „Więcej" na końcu paska.
  const past = useMemo(
    () => services.filter(s => s.date < today).sort((a, b) => compareServices(b, a)).slice(0, 10),
    [services, today],
  )

  const upcomingIds = useMemo(() => upcoming.map(s => s.id), [upcoming])
  const pastIds = useMemo(() => past.map(s => s.id), [past])
  // Jedno zapytanie na oba zestawy — klucz i tak sortuje id, więc cache trzyma.
  const countedIds = useMemo(() => [...upcomingIds, ...pastIds], [upcomingIds, pastIds])
  const { data: songCounts = {} } = useServiceSongCounts(countedIds)
  const countFor = (id: string) => songCounts[id] ?? { sung: 0, planned: 0 }

  // Karuzel nadchodzących nabożeństw (gdy ≥2). Kropki pokazują aktywną kartę.
  const carouselRef = useRef<HTMLDivElement>(null)
  const [activeIdx, setActiveIdx] = useState(0)
  const onCarouselScroll = () => {
    const el = carouselRef.current
    if (!el) return
    const first = el.firstElementChild as HTMLElement | null
    const step = first ? first.offsetWidth + 12 : el.clientWidth
    setActiveIdx(Math.max(0, Math.min(cards.length - 1, Math.round(el.scrollLeft / step))))
  }

  const locationName = locations.find(l => l.id === locationId)?.name
  const locSuffix = locationName ? ` · ${locationName}` : ''
  const card = (c: typeof cards[number]) => c.kind === 'service' ? (
    <TodayCard
      key={c.service.id}
      service={c.service}
      event={eventOf(c.service, events)}
      isToday={c.service.date === today}
      songCount={countFor(c.service.id)}
      onOpen={() => navigate(`/live/${c.service.id}`, upcoming.length > 1 ? { state: { navServiceIds: upcomingIds } } : undefined)}
    />
  ) : (
    <SuggestionCard
      key={c.suggestion.key}
      suggestion={c.suggestion}
      event={eventOf(c.suggestion, events)}
      startsIn={c.startsIn}
      isToday={c.suggestion.date === today}
      onAccept={() => setAdding({ suggestion: c.suggestion })}
    />
  )
  const pendingCount = pendingTags.length
  const topSungIds = useMemo(() => topSung.map(r => r.id), [topSung])

  return (
    <div className="screen">
      {/* header */}
      <div className="app-header">
        <div>
          <div className="sub" style={{ marginBottom: 2 }}>Dzień dobry</div>
          <h1>{leader?.name?.split(' ')[0] ?? '—'}</h1>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <LocationChip
            value={locationName}
            onClick={() => navigate('/settings', { state: { tab: 'filters', highlight: 'location' } })}
          />
          <button className="icon-btn" aria-label="Ustawienia" onClick={() => navigate('/settings')}>
            <Settings size={21} strokeWidth={1.7} />
          </button>
        </div>
      </div>

      <div className="screen-pad">
        {/* nabożeństwa i propozycje z kalendarza: karuzel gdy ≥2, pojedyncza karta gdy 1 */}
        {cards.length >= 2 ? (
          <>
            <div className="svc-carousel" ref={carouselRef} onScroll={onCarouselScroll}>
              {cards.map(card)}
            </div>
            <div className="svc-dots">
              {cards.map((_, i) => (
                <span key={i} className={`svc-dot${i === activeIdx ? ' on' : ''}`} />
              ))}
            </div>
          </>
        ) : cards.length === 1 ? card(cards[0]) : !loadedServices ? <Waiting /> : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '16px 4px', color: 'var(--text-3)', fontSize: 15 }}>
            <CalendarDays size={16} strokeWidth={1.5} style={{ flexShrink: 0, opacity: 0.55 }} />
            {locationName ? `Brak nadchodzących nabożeństw w: ${locationName}` : 'Brak nadchodzących nabożeństw'}
          </div>
        )}

        {upcoming.map(s => <MovedNotice key={s.id} service={s} named />)}

        {/* moderation banner */}
        {pendingCount > 0 && (
          <div className="card" style={{ padding: '12px 14px', marginTop: 12, display: 'flex', alignItems: 'center', gap: 11, cursor: 'pointer' }}
            onClick={() => navigate('/moderation')}>
            <div style={{ width: 38, height: 38, borderRadius: 'var(--r-md)', background: 'var(--src-user-soft)', color: 'var(--src-user)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
              <Filter size={17} strokeWidth={1.7} />
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: 15 }}>Moderacja tagów</div>
              <div className="count-line">{pendingCount} oczekujących zmian</div>
            </div>
            <span className="user-count">{pendingCount}</span>
          </div>
        )}

        {proposalCount > 0 && (
          <button className="card ai-entry" style={{ marginTop: 12 }} onClick={() => navigate('/tag-proposals')}>
            <span className="ai-ico"><Sparkles size={18} strokeWidth={1.8} /></span>
            <span style={{ flex: 1 }}>
              <span style={{ display: 'block', fontWeight: 600, fontSize: 15 }}>Propozycje AI</span>
              <span className="count-line">Zmiany w tagach do przejrzenia</span>
            </span>
            <span className="ai-count">{proposalCount}</span>
          </button>
        )}

        {/* new service button */}
        <button className="btn btn-ghost btn-block" style={{ marginTop: 12 }} onClick={() => setAdding({})}>
          <Plus size={18} strokeWidth={1.7} /> Nowe nabożeństwo
        </button>

        {/* ostatnio odbyte — poziomy pasek kafelków */}
        {past.length > 0 && (
          <>
            <div className="sec-h">
              <div className="t-label" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <History size={14} strokeWidth={1.7} />
                Ostatnio odbyte
              </div>
            </div>
            <div className="past-strip">
              {past.map(s => (
                <PastServiceTile
                  key={s.id}
                  service={s}
                  sung={countFor(s.id).sung}
                  showLocation={!locationId}
                  onClick={() => navigate(`/live/${s.id}`)}
                />
              ))}
              <PastMoreTile onClick={() => navigate('/services')} />
            </div>
          </>
        )}

        {/* najczęściej śpiewane — w zakresie globalnego filtra lokalizacji.
            Bez własnych filtrów: „jak dawno" i węższe kryteria mieszkają teraz
            na ekranie „Pieśni", tutaj zostaje sam ranking. */}
        <div className="sec-h">
          <div className="t-label" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <BarChart2 size={14} strokeWidth={1.7} />
            {'Najczęściej śpiewane' + locSuffix}
          </div>
        </div>
        <div className="card list-rows" style={{ padding: '4px 14px' }}>
          {topSung.length === 0
            ? loadedTop ? <div style={{ padding: '14px 0', color: 'var(--text-3)', fontSize: 14 }}>Brak danych</div> : <Waiting />
            : topSung.map((r, i) => (
              <TopRow key={r.id} rank={i + 1}
                collectionShortName={r.collection_short_name} number={r.number}
                title={r.title} count={r.sung_count}
                onClick={() => openSong(r.id, topSungIds)} />
            ))}
        </div>
      </div>

      <NewServiceSheet
        open={adding !== null}
        onClose={() => setAdding(null)}
        defaultLeaderId={leader?.id}
        suggestion={adding?.suggestion}
      />
    </div>
  )
}
