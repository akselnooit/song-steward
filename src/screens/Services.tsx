import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { LocationChip, Waiting } from '../components/ui'
import { NewServiceSheet } from '../components/NewServiceSheet'
import { useServices, useLocations, useSungServiceSongs } from '../lib/queries'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { useLocationFilter } from '../hooks/useLocationFilter'
import { useScrollRestore } from '../hooks/useScrollRestore'
import type { ServiceWithRefs } from '../lib/types'
import { formatTimePL, monthPL, shortMonthPL, todayStr, weekdayPL } from '../lib/dates'
import { groupServices } from '../lib/serviceList'

/** Pod numerem dnia stoi to, czego nie mówi nagłówek: przy nadchodzących miesiąc, w miesiącach dzień tygodnia. */
function ServiceRow({ service, isToday, ahead, sung, onClick }: {
  service: ServiceWithRefs; isToday: boolean; ahead: boolean; sung: number; onClick: () => void
}) {
  const when = ahead ? `${weekdayPL(service.date)} ${formatTimePL(service.start_time)}` : formatTimePL(service.start_time)
  return (
    <button className={`svc-row${isToday ? ' today' : ''}`} onClick={onClick}>
      <span className="svc-day">
        <b>{Number(service.date.slice(8))}</b>
        <span>{ahead ? shortMonthPL(service.date) : weekdayPL(service.date)}</span>
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span className="svc-row-title">{service.category.name}</span>
        <span className="svc-row-sub">
          {[when, service.location.name, service.leader?.name].filter(Boolean).join(' · ')}
        </span>
      </span>
      {isToday ? <span className="today-pill">DZIŚ</span>
        : sung > 0 && <span className="svc-row-n"><b>{sung}</b> {sung === 1 ? 'pieśń' : 'pieśni'}</span>}
    </button>
  )
}

export function Services() {
  const navigate = useNavigate()
  const { leader } = useCurrentUser()
  const [locationId] = useLocationFilter()
  const [newOpen, setNewOpen] = useState(false)
  const screenRef = useRef<HTMLDivElement>(null)

  const { data: services } = useServices(locationId)
  const { data: locations = [] } = useLocations()
  const { data: sungRows = [] } = useSungServiceSongs()

  // Powrót z ekranu nabożeństwa ma wracać tam, gdzie użytkownik był — szukanie
  // konkretnego wpisu na długiej liście inaczej zaczyna się od nowa.
  useScrollRestore('services', screenRef, !!services?.length)

  const today = todayStr()
  const { upcoming, months } = useMemo(() => groupServices(services ?? [], today), [services, today])
  const sungIn = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { service_id } of sungRows) counts.set(service_id, (counts.get(service_id) ?? 0) + 1)
    return counts
  }, [sungRows])
  const locationName = locations.find(l => l.id === locationId)?.name

  const section = (label: string, list: ServiceWithRefs[]) => (
    <section key={label}>
      <div className="sec-h"><h2 className="month-h">{label}</h2></div>
      <div className="card list-rows" style={{ overflow: 'hidden' }}>
        {list.map(s => (
          <ServiceRow key={s.id} service={s} isToday={s.date === today} ahead={s.date >= today} sung={sungIn.get(s.id) ?? 0}
            onClick={() => navigate(`/live/${s.id}`)} />
        ))}
      </div>
    </section>
  )

  return (
    <div className="screen" ref={screenRef}>
      <div className="app-header" style={{ paddingBottom: 0 }}>
        <h1>Nabożeństwa</h1>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <LocationChip value={locationName} onClick={() => navigate('/settings', { state: { tab: 'filters', highlight: 'location' } })} />
          <button className="icon-btn main" aria-label="Nowe nabożeństwo" onClick={() => setNewOpen(true)}>
            <Plus size={22} strokeWidth={2} />
          </button>
        </div>
      </div>

      <div className="screen-pad">
        {!services ? <Waiting /> : services.length === 0 && (
          <div style={{ textAlign: 'center', color: 'var(--text-3)', padding: '40px 0', fontSize: 15 }}>
            {locationId ? `Brak nabożeństw w lokalizacji ${locationName}` : 'Brak nabożeństw'}
          </div>
        )}
        {upcoming.length > 0 && section('Nadchodzące', upcoming)}
        {months.map(m => section(monthPL(m.month), m.services))}
        {locationId && (
          <div className="hint" style={{ justifyContent: 'center', marginTop: 14, width: '100%' }}>
            Pokazano nabożeństwa w: {locationName}
          </div>
        )}
      </div>

      <NewServiceSheet
        open={newOpen}
        onClose={() => setNewOpen(false)}
        defaultLeaderId={leader?.id}
      />
    </div>
  )
}
