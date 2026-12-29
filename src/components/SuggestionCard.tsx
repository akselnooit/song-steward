import { CalendarDays, CalendarRange, MapPin } from 'lucide-react'
import { kindOf, nameOf } from '../lib/serviceName'
import { formatDatePL, formatTimePL, startsInPL, untilDayPL } from '../lib/dates'
import type { ChurchEvent, ServiceSuggestion } from '../lib/types'

/** Spotkanie z kalendarza zboru, którego nikt jeszcze nie dodał. Przerywany obrys mówi: to dopiero propozycja. */
export function SuggestionCard({ suggestion: s, event, startsIn, isToday, onAccept }: {
  suggestion: ServiceSuggestion; event?: ChurchEvent; startsIn: number | null; isToday: boolean; onAccept: () => void
}) {
  const kind = kindOf(s)
  return (
    <div className="hero suggested">
      <div className="hero-when">
        <span className={isToday ? 'today-pill' : 'soon-pill'}>{isToday ? 'DZIŚ' : untilDayPL(s.date)}</span>
        <span>{formatDatePL(s.date)}</span>
      </div>
      <div className="hero-main">
        <span className="hero-time">{formatTimePL(s.start_time)}</span>
        <span className="hero-title">{nameOf(s)}</span>
      </div>
      <div className="hero-meta">
        <span><MapPin size={15} strokeWidth={1.8} /> {s.location.name}</span>
        {kind && <span>{kind}</span>}
        {event && <span><CalendarRange size={15} strokeWidth={1.8} /> {event.name}</span>}
      </div>
      <button className={`btn btn-block ${startsIn !== null ? 'btn-primary' : 'btn-ghost'}`} onClick={onAccept}>
        {startsIn !== null ? 'Zaczynamy' : 'Przygotuj pieśni'}
      </button>
      <div className="hero-counts">
        <span className="from-calendar">
          <CalendarDays size={15} strokeWidth={1.8} /> Z kalendarza{startsIn !== null && ` · ${startsInPL(startsIn)}`}
        </span>
      </div>
    </div>
  )
}
