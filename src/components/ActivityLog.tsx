import { ErrorNote } from './AuthFrame'
import { messageOf } from '../lib/api'
import { askedLabel } from '../lib/connections'
import { formatMomentPL } from '../lib/dates'
import { useConnectionLog } from '../lib/queries'

/** Co zrobił program: kiedy, o co pytał i co dostał. Bez `connection` pokazuje dziennik całego zespołu. */
export function ActivityLog({ connection }: { connection?: string }) {
  const { data, error, isPending, hasNextPage, fetchNextPage, isFetchingNextPage } = useConnectionLog(connection)
  const entries = data?.pages.flatMap(p => p.entries) ?? []

  if (isPending) return <div className="hint">Wczytuję…</div>
  return (
    <>
      {error && <ErrorNote>{messageOf(error)}</ErrorNote>}
      {!error && !entries.length && <div className="hint">Jeszcze nic tu nie ma.</div>}
      {entries.length > 0 && (
        <div className="card" style={{ overflow: 'hidden' }}>
          <div className="list-rows">
            {entries.map(e => {
              const asked = askedLabel(e.input)
              return (
                <div key={e.id} style={{ padding: '12px 14px', overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: 13.5, color: 'var(--text-3)' }}>
                    {formatMomentPL(e.at)}{!connection && ` · ${e.userName} · ${e.clientName}`}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '3px 0' }}>
                    <span style={{ fontWeight: 600, fontSize: 15 }}>{e.title}</span>
                    {e.writes && <span style={{ fontSize: 12.5, fontWeight: 700, padding: '1px 8px', borderRadius: 'var(--r-pill)', background: 'var(--accent-soft)', color: 'var(--accent)' }}>zapis</span>}
                  </div>
                  {asked && <div style={{ fontSize: 14, color: 'var(--text-2)', lineHeight: 1.45 }}>Pytanie: {asked}</div>}
                  <div style={{ fontSize: 14, color: e.ok === false ? 'var(--danger)' : 'var(--text-2)', lineHeight: 1.45 }}>
                    {e.ok === null ? 'Przerwane, bez wyniku' : `${e.ok ? 'Wynik' : 'Odmowa'}: ${e.summary}`}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {hasNextPage && (
        <button className="btn btn-ghost btn-block" style={{ marginTop: 10 }} disabled={isFetchingNextPage} onClick={() => fetchNextPage()}>
          {isFetchingNextPage ? 'Wczytuję…' : 'Pokaż starsze'}
        </button>
      )}
    </>
  )
}
