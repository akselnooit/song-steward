import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ExternalLink, FolderOpen } from 'lucide-react'
import { Sheet } from './ui'
import { api, messageOf } from '../lib/api'

interface Backups {
  available: boolean
  drive: { folderUrl: string; account: string | null } | null
  backups: { id: string; createdAt: string; url: string; size: number }[]
  failure: { error: string; createdAt: string } | null
}

const when = (iso: string) => new Date(iso).toLocaleString('pl-PL', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const sizeOf = (bytes: number) => bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} kB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
// Kopia robi się co noc; po półtorej doby ciszy coś jest nie tak, nawet bez zgłoszonego błędu.
const LATE_MS = 36 * 60 * 60 * 1000

/** Kopie zapasowe na Dysku Google. Tylko dla administratora. */
export function BackupsCard() {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { data, error: loadError } = useQuery({ queryKey: ['backups'], queryFn: () => api<Backups>('backups'), staleTime: 0 })

  const last = data?.backups[0]
  const late = !!last && Date.now() - new Date(last.createdAt).getTime() > LATE_MS
  const bad = !!data?.failure || late

  const connect = async () => {
    setError(null)
    try {
      window.location.href = (await api<{ url: string }>('drive/connect', {})).url
    } catch (err) {
      setError(messageOf(err))
    }
  }

  const summary = loadError ? messageOf(loadError)
    : !data ? 'Sprawdzam…'
      : !data.drive ? 'Dysk Google nie jest połączony'
        : last ? `Ostatnia udana: ${when(last.createdAt)}` : 'Pierwsza kopia zrobi się w nocy'

  return (
    <>
      <button className="card" onClick={() => setOpen(true)}
        style={{ width: '100%', textAlign: 'left', padding: 14, marginBottom: 14, display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}>
        <div style={{
          width: 38, height: 38, borderRadius: 'var(--r-md)', display: 'grid', placeItems: 'center', flexShrink: 0,
          background: bad ? 'var(--danger-soft)' : 'var(--accent-soft)', color: bad ? 'var(--danger)' : 'var(--accent)',
        }}>
          {bad ? <AlertTriangle size={19} strokeWidth={1.7} /> : <CheckCircle2 size={19} strokeWidth={1.7} />}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--text)' }}>Kopie zapasowe</div>
          <div className="count-line">{summary}</div>
        </div>
      </button>

      <Sheet open={open} onClose={() => setOpen(false)}>
        <h2 className="t-title" style={{ fontSize: 20, margin: '0 0 6px' }}>Kopie zapasowe</h2>
        <p style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.5, margin: '0 0 16px' }}>
          Co noc cała baza trafia zaszyfrowana na Dysk Google{data?.drive?.account ? ` (${data.drive.account})` : ''}.
        </p>
        {(error || data?.failure || late) && (
          <div role="alert" style={{ background: 'var(--danger-soft)', border: '1px solid var(--danger-bd)', borderRadius: 'var(--r-md)', padding: '12px 14px', marginBottom: 14, color: 'var(--danger)', fontSize: 13.5, lineHeight: 1.5 }}>
            {error ?? (data?.failure
              ? `Kopia z ${when(data.failure.createdAt)} nie dotarła na Dysk: ${data.failure.error}`
              : 'Od ponad półtorej doby nie było udanej kopii.')}
          </div>
        )}
        {data?.drive && (
          <a className="btn btn-primary btn-block" href={data.drive.folderUrl} target="_blank" rel="noreferrer" style={{ textDecoration: 'none', marginBottom: 14 }}>
            <FolderOpen size={18} strokeWidth={1.7} /> Otwórz folder na Dysku Google
          </a>
        )}
        {!!data?.backups.length && (
          <div className="card" style={{ overflow: 'hidden', marginBottom: 14 }}>
            <div className="list-rows">
              {data.backups.map(b => (
                <a key={b.id} href={b.url} target="_blank" rel="noreferrer"
                  style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', minHeight: 52, color: 'var(--text)', textDecoration: 'none' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 14.5, fontWeight: 500 }}>{when(b.createdAt)}</div>
                    <div style={{ fontSize: 13.5, color: 'var(--text-3)', marginTop: 2 }}>{sizeOf(b.size)}, sprawdzona</div>
                  </div>
                  <ExternalLink size={15} strokeWidth={1.7} style={{ color: 'var(--text-3)' }} />
                </a>
              ))}
            </div>
          </div>
        )}
        {data && !data.available && <div className="hint">Najpierw trzeba dodać na serwerze dane dostępu do Google.</div>}
        {data?.available && (
          <button className="btn btn-ghost btn-block" onClick={connect}>
            {data.drive ? 'Połącz inne konto Google' : 'Połącz Dysk Google'}
          </button>
        )}
      </Sheet>
    </>
  )
}
