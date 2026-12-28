import { Check, Sparkles, X } from 'lucide-react'
import { Sheet } from './ui'
import { useTagCategories, useTags } from '../lib/queries'

/** Co znaczy tag i kiedy go używać. Przy propozycji AI także powód i decyzja. */
export function TagInfoSheet({ tagId, proposal, onDecide, onClose }: {
  tagId: string | null
  proposal?: { action: 'add' | 'remove'; reason: string } | null
  onDecide?: (accept: boolean) => void
  onClose: () => void
}) {
  const { data: tags = [] } = useTags()
  const { data: categories = [] } = useTagCategories()
  const tag = tags.find(t => t.id === tagId)

  return (
    <Sheet open={!!tag} onClose={onClose}>
      {tag && (
        <>
          <div className="t-label">{categories.find(c => c.id === tag.category_id)?.name}</div>
          <h2 className="t-title" style={{ fontSize: 22, margin: '4px 0 12px' }}>{tag.name}</h2>
          <p style={{ fontSize: 15, lineHeight: 1.55, color: 'var(--text-2)', margin: '0 0 20px' }}>
            {tag.description || 'Ten tag nie ma jeszcze opisu. Dodasz go w Ustawieniach → Słowniki danych → Tagi.'}
          </p>
          {proposal && (
            <div className="ai-note">
              <div className="ai-note-head">
                <Sparkles size={15} strokeWidth={2} /> {proposal.action === 'add' ? 'AI proponuje dodać' : 'AI proponuje zabrać'}
              </div>
              <p style={{ margin: '6px 0 14px', fontSize: 14.5, lineHeight: 1.5 }}>{proposal.reason}</p>
              {onDecide && (
                <div style={{ display: 'flex', gap: 10 }}>
                  <button className="btn btn-ghost" style={{ flex: 1 }} onClick={() => onDecide(false)}><X size={17} /> Odrzuć</button>
                  <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => onDecide(true)}><Check size={17} /> Zatwierdź</button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </Sheet>
  )
}
