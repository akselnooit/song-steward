import { CalendarClock } from 'lucide-react'
import { formatDatePL, formatTimePL } from '../lib/dates'
import { useAnswerMove, useSuggestions } from '../lib/queries'
import { movedTo } from '../lib/suggestions'
import { nameOf } from '../lib/serviceName'
import type { ServiceWithRefs } from '../lib/types'

/** Zbór przesunął spotkanie, z którego powstało to nabożeństwo. Pyta raz na każdą zmianę. */
export function MovedNotice({ service, named }: {
  service: ServiceWithRefs
  /** Na pulpicie trzeba powiedzieć, o które nabożeństwo chodzi. */
  named?: boolean
}) {
  const { data: suggestions = [] } = useSuggestions()
  const answer = useAnswerMove()
  const event = movedTo(service, suggestions)
  if (!event) return null
  const when = event.date === service.date ? formatTimePL(event.start_time) : `${formatDatePL(event.date)}, ${formatTimePL(event.start_time)}`
  return (
    <div className="moved" role="status">
      <div className="moved-text">
        <CalendarClock size={18} strokeWidth={1.8} />
        <span>
          {named && `${nameOf(service)}, ${formatDatePL(service.date)}, ${formatTimePL(service.start_time)}. `}
          W kalendarzu jest teraz {when}. Zmienić?
        </span>
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <button className="btn btn-ghost" style={{ flex: 1 }} onClick={() => answer.mutate({ service, event, move: false })}>Zostaw</button>
        <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => answer.mutate({ service, event, move: true })}>Zmień</button>
      </div>
    </div>
  )
}
