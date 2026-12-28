import { MapPin } from 'lucide-react'

interface LocationChipProps {
  value?: string
  onClick?: () => void
}

export function LocationChip({ value, onClick }: LocationChipProps) {
  const active = value && value !== 'Wszystkie'

  if (!active) {
    return (
      <button className="icon-btn" onClick={onClick} aria-label="Filtr lokalizacji">
        <MapPin size={20} strokeWidth={1.7} />
      </button>
    )
  }

  return (
    <button className="loc-chip" onClick={onClick} title="Zmień w Ustawieniach → Preferencje">
      <MapPin size={15} strokeWidth={1.7} />
      {value}
    </button>
  )
}
