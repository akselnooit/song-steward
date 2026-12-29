import { useMemo, useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { HRow, TimePicker } from './ui'
import { useLocations, useServiceCategories, useServices, useWorshipLeaders } from '../lib/queries'
import { formatTimePL, timeKey } from '../lib/dates'
import { nameOf } from '../lib/serviceName'
import { byUsage, clashingService } from '../lib/setlist'

export interface ServiceFields {
  date: string
  start_time: string
  location_id: string
  category_id: string
  worship_leader_id: string | null
  title: string | null
}

function Choice({ label, options, value, onChange, last }: {
  label: string; options: { id: string; name: string }[]; value: string; onChange: (id: string) => void; last?: boolean
}) {
  return (
    <>
      <div className="t-label" style={{ marginBottom: 8 }}>{label}</div>
      <HRow selected={value} style={{ marginBottom: last ? 24 : 18 }}>
        {options.map(o => (
          <button key={o.id} className={`tag${value === o.id ? ' include' : ''}`} aria-pressed={value === o.id}
            data-selected={value === o.id ? 'true' : undefined} onClick={() => onChange(o.id)}>
            {o.name}
          </button>
        ))}
      </HRow>
    </>
  )
}

/**
 * Pola nabożeństwa, wspólne dla tworzenia i edycji. Wartości początkowe czyta raz,
 * więc arkusz montuje formularz dopiero przy otwarciu.
 */
export function ServiceForm({ title, note, initial, ownId, submitLabel, busyLabel, busy, onSubmit }: {
  title: string
  /** Skąd pochodzą wypełnione pola. */
  note?: ReactNode
  /** Brak godziny = trzeba ją świadomie wybrać: dwa nabożeństwa jednego dnia różni tylko ona. */
  initial: Omit<ServiceFields, 'start_time'> & { start_time: string | null }
  ownId?: string
  submitLabel: string
  busyLabel: string
  busy: boolean
  onSubmit: (fields: ServiceFields) => void
}) {
  const { data: locations = [] } = useLocations()
  const { data: categories = [] } = useServiceCategories()
  const { data: leaders = [] } = useWorshipLeaders()
  const { data: services = [] } = useServices()

  const [date, setDate] = useState(initial.date)
  // Z bazy przychodzi „19:00:00", a wybór godziny działa na „19:00".
  const [time, setTime] = useState(initial.start_time && timeKey(initial.start_time))
  const [locationId, setLocationId] = useState(initial.location_id)
  const [categoryId, setCategoryId] = useState(initial.category_id)
  const [leaderId, setLeaderId] = useState(initial.worship_leader_id ?? '')
  const [name, setName] = useState(initial.title ?? '')
  // Zwykle wystarcza kategoria, więc puste pole nie zajmuje miejsca. Nazwę z kalendarza widać od razu.
  const [naming, setNaming] = useState(!!initial.title)

  const orderedCategories = useMemo(() => byUsage(categories, services), [categories, services])
  const clash = clashingService(services, { date, time, locationId }, ownId)
  const complete = date && time && locationId && categoryId && !clash

  const submit = () => {
    if (!complete || !time) return
    onSubmit({ date, start_time: time, location_id: locationId, category_id: categoryId, worship_leader_id: leaderId || null, title: name.trim() || null })
  }

  return (
    <>
      <div className="t-title" style={{ fontSize: 20, marginBottom: note ? 6 : 20 }}>{title}</div>
      {note && <div className="from-calendar" style={{ marginBottom: 20 }}>{note}</div>}

      <label className="t-label" style={{ display: 'block', marginBottom: 8 }} htmlFor="service-date">Data</label>
      <input id="service-date" type="date" className="field" style={{ padding: '13px 14px', marginBottom: 18 }}
        value={date} onChange={e => setDate(e.target.value)} />

      <div className="t-label" style={{ marginBottom: 8 }}>Godzina</div>
      <TimePicker value={time} onChange={setTime} />

      <Choice label="Lokalizacja" options={locations} value={locationId} onChange={setLocationId} />
      <Choice label="Kategoria" options={orderedCategories} value={categoryId} onChange={setCategoryId} />
      {naming ? (
        <>
          <label className="t-label" style={{ display: 'block', marginBottom: 8 }} htmlFor="service-name">Nazwa (opcjonalnie)</label>
          <input id="service-name" className="field" style={{ padding: '13px 14px', marginBottom: 18 }} maxLength={120} autoComplete="off"
            autoFocus={!initial.title} value={name} onChange={e => setName(e.target.value)} />
        </>
      ) : (
        <button type="button" className="link-btn quiet" style={{ margin: '-10px 0 8px' }} onClick={() => setNaming(true)}>
          <Plus size={16} strokeWidth={1.9} aria-hidden /> Dodaj nazwę
        </button>
      )}
      {/* „Brak" jest jawnym kafelkiem: bywają nabożeństwa bez konkretnej osoby. */}
      <Choice label="Prowadzący muzykę (opcjonalnie)" options={[{ id: '', name: 'Brak' }, ...leaders]}
        value={leaderId} onChange={id => setLeaderId(now => now === id ? '' : id)} last />

      {clash && (
        <div role="alert" style={{ fontSize: 13, color: 'var(--danger)', marginBottom: 14, lineHeight: 1.45 }}>
          W tej lokalizacji jest już nabożeństwo o {formatTimePL(clash.start_time)} tego dnia
          ({nameOf(clash)}). Zmień godzinę albo otwórz istniejące.
        </div>
      )}

      <button className="btn btn-primary btn-block" disabled={!complete || busy} onClick={submit}>
        {busy ? busyLabel : submitLabel}
      </button>
    </>
  )
}
