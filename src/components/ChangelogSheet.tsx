import { Sheet } from './ui'
import { formatDateWithYearPL } from '../lib/dates'
import { RELEASES } from '../lib/changelog'

/** Co zmieniło się w kolejnych wersjach aplikacji. */
export function ChangelogSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose}>
      <h2 className="t-title" style={{ fontSize: 20, margin: '0 0 6px' }}>Co się zmieniło</h2>
      {RELEASES.map(r => (
        <section key={r.version} style={{ paddingTop: 16 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 6 }}>
            <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Wersja {r.version}</h3>
            <span className="count-line">{formatDateWithYearPL(r.date)}</span>
          </div>
          <ul className="changes">
            {r.changes.map(c => <li key={c}>{c}</li>)}
          </ul>
        </section>
      ))}
    </Sheet>
  )
}
