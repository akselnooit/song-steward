import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarRange, ChevronRight, Plus } from 'lucide-react'
import { formatTimePL, rangePL, shortMonthPL, weekdayPL } from '../lib/dates'
import { byEvent } from '../lib/events'
import { kindOf, nameOf } from '../lib/serviceName'
import type { ChurchEvent, ServiceSuggestion, ServiceWithRefs } from '../lib/types'

const line = (parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ')

/** Pod numerem dnia stoi to, czego nie mówi nagłówek: przy nadchodzących miesiąc, w miesiącach dzień tygodnia. */
export function ServiceRow({ service, isToday, ahead, sung, onClick }: {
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
        <span className="svc-row-title">{nameOf(service)}</span>
        <span className="svc-row-sub">{line([when, kindOf(service), service.location.name, service.leader?.name])}</span>
      </span>
      {isToday && <span className="today-pill">DZIŚ</span>}
      {!ahead && sung > 0 && <span className="svc-row-n"><b>{sung}</b> {sung === 1 ? 'pieśń' : 'pieśni'}</span>}
    </button>
  )
}

/** Spotkanie z kalendarza zboru; tapnięcie otwiera wypełniony formularz. */
export function SuggestionRow({ suggestion: s, onClick }: { suggestion: ServiceSuggestion; onClick: () => void }) {
  return (
    <button className="svc-row suggested" onClick={onClick}>
      <span className="svc-day"><b>{Number(s.date.slice(8))}</b><span>{shortMonthPL(s.date)}</span></span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span className="svc-row-title">{nameOf(s)}</span>
        <span className="svc-row-sub">{line([`${weekdayPL(s.date)} ${formatTimePL(s.start_time)}`, kindOf(s), s.location.name])}</span>
      </span>
      <Plus size={20} strokeWidth={1.9} aria-hidden style={{ flexShrink: 0, color: 'var(--accent)' }} />
    </button>
  )
}

/** Wiersze listy, a obozy i konferencje w jednym kawałku pod swoją nazwą, która otwiera całe wydarzenie. */
export function EventRows<T extends { date: string; location_id: string }>({ list, events, row }: {
  list: T[]; events: ChurchEvent[]; row: (item: T) => ReactNode
}) {
  const navigate = useNavigate()
  return byEvent(list, events).map(({ event, items }) => event ? (
    <div key={event.key} className="event-group">
      <button className="event-head" onClick={() => navigate(`/event/${encodeURIComponent(event.key)}`)}>
        <CalendarRange size={16} strokeWidth={1.8} aria-hidden />
        <span className="event-name">{event.name}</span>
        <span className="event-when">{rangePL(event.starts_on, event.ends_on, 'short')}</span>
        <ChevronRight size={16} strokeWidth={1.8} aria-hidden />
      </button>
      <div className="list-rows">{items.map(row)}</div>
    </div>
  ) : items.map(row))
}
