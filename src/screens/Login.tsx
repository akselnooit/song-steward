import { useEffect, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { browserSupportsWebAuthn } from '@simplewebauthn/browser'
import { Hourglass, Lock, ScanFace, Send, User } from 'lucide-react'
import { AuthFrame, ErrorNote } from '../components/AuthFrame'
import { TelegramWait, type TelegramRequest } from '../components/TelegramWait'
import { api, messageOf } from '../lib/api'
import { refreshSession, useSession } from '../lib/session'
import { readPending, requestWithPasskey, signInWithPasskey, writePending, type Pending } from '../lib/signIn'

/** `purpose`: po co ta osoba się loguje, gdy przysłał ją tu inny program. */
export function Login({ purpose }: { purpose?: string }) {
  const user = useSession()
  const [pending, setPendingState] = useState<Pending | null>(readPending)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Prośba o dostęp to te same sposoby co logowanie, tylko z imieniem.
  const [asking, setAsking] = useState(false)
  const [name, setName] = useState('')

  const { data: methods } = useQuery({
    queryKey: ['login-methods'],
    queryFn: () => api<{ telegram: boolean }>('login'),
    staleTime: 0,
  })

  // Kto ma jeszcze ważną sesję, nie powinien oglądać ekranu logowania.
  useEffect(() => { refreshSession() }, [])

  // Po akceptacji urządzenie wchodzi samo; po odrzuceniu konto znika i trzeba to powiedzieć.
  const wasWaiting = useRef(false)
  useEffect(() => {
    if (user === null && wasWaiting.current) setError('Administrator nie zaakceptował tej prośby.')
    wasWaiting.current = user === 'pending'
    if (user !== 'pending') return
    const check = () => { if (!document.hidden) refreshSession() }
    const timer = window.setInterval(check, 5000)
    document.addEventListener('visibilitychange', check)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', check) }
  }, [user])

  const setPending = (next: Pending | null) => {
    writePending(next)
    setPendingState(next)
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

  const finish = async () => {
    setPending(null)
    await refreshSession()
  }

  const passkey = () => attempt(async () => {
    if (asking) await requestWithPasskey(name)
    else await signInWithPasskey()
    await finish()
  })

  const telegram = () => attempt(async () => {
    const request = await api<TelegramRequest>(asking ? 'request/telegram' : 'login/telegram', { name })
    setPending({ startedAt: Date.now(), ...request })
  })

  if (user === 'pending') {
    return (
      <AuthFrame>
        <div className="card fin" style={{ padding: 20, textAlign: 'center' }}>
          <Hourglass size={26} strokeWidth={1.6} style={{ color: 'var(--accent)', margin: '0 auto 12px' }} />
          <div className="t-title" style={{ fontSize: 18, marginBottom: 6 }}>Czekamy na akceptację</div>
          <p role="status" style={{ color: 'var(--text-2)', fontSize: 14, lineHeight: 1.5, margin: 0 }}>
            Administrator dostał Twoją prośbę. Możesz zamknąć aplikację. Gdy ją zaakceptuje, wejdziesz stąd od razu.
          </p>
        </div>
        <button className="link-btn" style={{ display: 'block', margin: '8px auto 0', fontSize: 13, minHeight: 48 }}
          onClick={() => attempt(async () => { await api('logout', {}); wasWaiting.current = false; await refreshSession() })}>
          Zaloguj się na inne konto
        </button>
      </AuthFrame>
    )
  }
  if (user) return <Navigate to="/" replace />
  const blocked = busy || (asking && name.trim().length < 2)

  return (
    <AuthFrame>
      {purpose && <p style={{ color: 'var(--text-2)', fontSize: 15, lineHeight: 1.5, margin: '0 0 18px', textAlign: 'center' }}>{purpose}</p>}
      {error && <ErrorNote>{error}</ErrorNote>}

      {pending ? (
        <div className="fin">
          <TelegramWait request={pending} onDone={finish}
            onFail={message => { setPending(null); setError(message) }} />
          <button className="link-btn" style={{ display: 'block', margin: '8px auto 0', fontSize: 13, minHeight: 48 }}
            onClick={() => { setPending(null); setError(null) }}>
            Zaloguj się inaczej
          </button>
        </div>
      ) : (
        <div className="fin">
          {asking && (
            <div style={{ marginBottom: 18 }}>
              <p style={{ color: 'var(--text-2)', fontSize: 14, lineHeight: 1.5, margin: '0 0 16px', textAlign: 'center' }}>
                Przedstaw się i wybierz, jak chcesz się logować. Administrator dostanie prośbę o akceptację.
              </p>
              <label className="t-label" htmlFor="name" style={{ display: 'block', marginBottom: 8 }}>Imię i nazwisko</label>
              <div className="field-wrap">
                <span className="field-ico"><User size={18} strokeWidth={1.7} /></span>
                <input id="name" className="field" autoComplete="name" maxLength={60} value={name} onChange={e => setName(e.target.value)} />
              </div>
            </div>
          )}
          <div style={{ display: 'grid', gap: 10 }}>
            {browserSupportsWebAuthn() && (
              <button className="btn btn-primary btn-block" onClick={passkey} disabled={blocked}>
                <ScanFace size={19} strokeWidth={1.7} />
                Face ID, odcisk palca lub PIN
              </button>
            )}
            {methods?.telegram && (
              <button className="btn btn-ghost btn-block" onClick={telegram} disabled={blocked}>
                <Send size={18} strokeWidth={1.7} />
                {asking ? 'Telegram' : 'Zaloguj przez Telegram'}
              </button>
            )}
          </div>

          <button className="btn btn-block" style={{ marginTop: 22, background: 'none', color: 'var(--accent)' }}
            onClick={() => { setAsking(!asking); setError(null) }}>
            {asking ? 'Mam już konto' : 'Nie masz konta? Poproś o dostęp'}
          </button>
          <div className="hint" style={{ justifyContent: 'center', textAlign: 'center', lineHeight: 1.5, width: '100%' }}>
            <Lock size={13} strokeWidth={1.7} style={{ flexShrink: 0 }} />
            Każde nowe konto zatwierdza administrator.
          </div>
        </div>
      )}
    </AuthFrame>
  )
}
