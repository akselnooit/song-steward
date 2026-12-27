import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { browserSupportsWebAuthn } from '@simplewebauthn/browser'
import { Info, ScanFace, Send } from 'lucide-react'
import { AuthFrame, ErrorNote } from '../components/AuthFrame'
import { TelegramWait, type TelegramRequest } from '../components/TelegramWait'
import { api, messageOf } from '../lib/api'
import { refreshSession } from '../lib/session'
import { addPasskey } from '../lib/signIn'

/** Pierwsze wejście z linku od administratora: wybór sposobu logowania. */
export function Invite() {
  const { key = '' } = useParams()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [request, setRequest] = useState<TelegramRequest | null>(null)

  const { data, error: invalid, isPending } = useQuery({
    queryKey: ['invite', key],
    queryFn: () => api<{ name: string }>('invite', { invite: key }),
    // Zaproszenie jest jednorazowe: ponowne pytanie po jego użyciu pokazałoby błąd zamiast sukcesu.
    staleTime: Infinity, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  })
  const { data: methods } = useQuery({
    queryKey: ['login-methods'],
    queryFn: () => api<{ telegram: boolean; email: boolean }>('login'),
    staleTime: 0,
  })

  const finish = async () => {
    await refreshSession()
    navigate('/', { replace: true })
  }

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch (err) {
      setError(messageOf(err))
    }
    setBusy(false)
  }

  if (isPending) return <AuthFrame><div className="hint" style={{ justifyContent: 'center' }}>Sprawdzam zaproszenie…</div></AuthFrame>
  if (invalid) {
    return (
      <AuthFrame>
        <ErrorNote>{messageOf(invalid)}</ErrorNote>
        <button className="btn btn-ghost btn-block" onClick={() => navigate('/login', { replace: true })}>
          Mam już konto, przejdź do logowania
        </button>
      </AuthFrame>
    )
  }

  const canUsePasskey = browserSupportsWebAuthn()

  return (
    <AuthFrame>
      {error && <ErrorNote>{error}</ErrorNote>}
      {request ? (
        <>
          <TelegramWait request={request} onDone={finish} onFail={message => { setRequest(null); setError(message) }} />
          <button className="link-btn" style={{ display: 'block', margin: '8px auto 0', fontSize: 13, minHeight: 48 }}
            onClick={() => setRequest(null)}>
            Wybierz inny sposób
          </button>
        </>
      ) : (
        <div className="fin">
          <div style={{ textAlign: 'center', marginBottom: 18 }}>
            <div className="t-title" style={{ fontSize: 20, marginBottom: 6 }}>Cześć, {data.name}!</div>
            <p style={{ color: 'var(--text-2)', fontSize: 14, lineHeight: 1.5, margin: 0 }}>
              Wybierz, jak chcesz się logować. Drugi sposób dodasz później w Ustawieniach.
            </p>
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            {canUsePasskey && (
              <button className="btn btn-primary btn-block" disabled={busy}
                onClick={() => attempt(async () => { await addPasskey(key); await finish() })}>
                <ScanFace size={19} strokeWidth={1.7} />
                Face ID, odcisk palca lub PIN
              </button>
            )}
            {methods?.telegram && (
              <button className="btn btn-ghost btn-block" disabled={busy}
                onClick={() => attempt(async () => setRequest(await api<TelegramRequest>('account/telegram', { invite: key })))}>
                <Send size={18} strokeWidth={1.7} />
                Telegram
              </button>
            )}
          </div>
          <div className="hint" style={{ marginTop: 18, lineHeight: 1.5, alignItems: 'flex-start' }}>
            <Info size={14} strokeWidth={1.7} style={{ flexShrink: 0, marginTop: 2 }} />
            {canUsePasskey
              ? 'Jeśli Face ID się nie pokazuje, otwórz ten link w Safari lub Chrome, a nie w oknie komunikatora.'
              : 'Aby użyć Face ID lub odcisku palca, otwórz ten link w Safari lub Chrome.'}
          </div>
        </div>
      )}
    </AuthFrame>
  )
}
