import { useNavigate } from 'react-router-dom'
import { Sheet } from './ui'
import { ServiceForm } from './ServiceForm'
import { useCreateService } from '../lib/queries'
import { useLocationFilter } from '../hooks/useLocationFilter'
import { todayStr } from '../lib/dates'

export function NewServiceSheet({ open, onClose, defaultLeaderId }: {
  open: boolean; onClose: () => void; defaultLeaderId?: string
}) {
  const navigate = useNavigate()
  const createService = useCreateService()
  const [locationId] = useLocationFilter()

  return (
    <Sheet open={open} onClose={onClose}>
      <ServiceForm
        title="Nowe nabożeństwo"
        initial={{
          date: todayStr(), start_time: null, location_id: locationId ?? '', category_id: '',
          worship_leader_id: defaultLeaderId ?? null,
        }}
        submitLabel="Utwórz i otwórz" busyLabel="Tworzenie…" busy={createService.isPending}
        onSubmit={fields => createService.mutate({ ...fields, notes: null }, {
          onSuccess: id => { onClose(); navigate(`/live/${id}`) },
        })}
      />
    </Sheet>
  )
}
