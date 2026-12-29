import { useNavigate } from 'react-router-dom'
import { CalendarDays } from 'lucide-react'
import { Sheet } from './ui'
import { ServiceForm } from './ServiceForm'
import { useCreateService, useOpenSuggestions } from '../lib/queries'
import { useLocationFilter } from '../hooks/useLocationFilter'
import { todayStr } from '../lib/dates'
import { calendarStart, eventFor } from '../lib/suggestions'
import type { ServiceSuggestion } from '../lib/types'

/** Nowe nabożeństwo: puste albo wypełnione z propozycji. Zapisuje się dopiero po potwierdzeniu. */
export function NewServiceSheet({ open, onClose, defaultLeaderId, suggestion }: {
  open: boolean; onClose: () => void; defaultLeaderId?: string; suggestion?: ServiceSuggestion
}) {
  const navigate = useNavigate()
  const createService = useCreateService()
  const [locationId] = useLocationFilter()
  const suggestions = useOpenSuggestions(true)

  return (
    <Sheet open={open} onClose={onClose}>
      <ServiceForm
        title="Nowe nabożeństwo"
        note={suggestion && <><CalendarDays size={15} strokeWidth={1.8} /> Z kalendarza: {suggestion.title}</>}
        initial={{
          date: suggestion?.date ?? todayStr(),
          start_time: suggestion?.start_time ?? null,
          location_id: suggestion?.location_id ?? locationId ?? '',
          category_id: suggestion?.category_id ?? '',
          worship_leader_id: defaultLeaderId ?? null,
        }}
        submitLabel="Utwórz i otwórz" busyLabel="Tworzenie…" busy={createService.isPending}
        onSubmit={fields => {
          const event = eventFor(fields, suggestions, suggestion)
          createService.mutate({
            ...fields, notes: null,
            calendar_key: event?.key ?? null, calendar_start: event ? calendarStart(event) : null,
          }, { onSuccess: id => { onClose(); navigate(`/live/${id}`) } })
        }}
      />
    </Sheet>
  )
}
