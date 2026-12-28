import { ChevronRight, Lock } from 'lucide-react'

interface CatBlockProps {
  name: string
  selectedCount?: number
  locked?: boolean
  /** Otwarciem steruje ekran, bo naraz ma być rozwinięta jedna kategoria. */
  open: boolean
  onToggle: () => void
  children: React.ReactNode
}

export function CatBlock({ name, selectedCount, locked, open, onToggle, children }: CatBlockProps) {
  return (
    <div className="cat-block">
      <button className="cat-head" aria-expanded={open} onClick={onToggle}>
        <span className="name">
          {name}
          {locked && <Lock size={13} />}
        </span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {selectedCount != null && selectedCount > 0 && (
            <span className="badge-col">{selectedCount}</span>
          )}
          <ChevronRight size={16} strokeWidth={1.7} className={`chev${open ? ' open' : ''}`} />
        </span>
      </button>
      {open && (
        <div className="cat-tags">
          {children}
        </div>
      )}
    </div>
  )
}
