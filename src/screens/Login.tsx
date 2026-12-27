import { useEffect, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { browserSupportsWebAuthn } from '@simplewebauthn/browser'
import { Hourglass, KeyRound, Lock, Mail, ScanFace, Send, User } from 'lucide-react'
import { AuthFrame, ErrorNote } from '../components/AuthFrame'
import { TelegramWait, type TelegramRequest } from '../components/TelegramWait'
import { api, messageOf } from '../lib/api'
import { refreshSession, useSession } from '../lib/session'
import { readPending, requestWithPasskey, signInWithPasskey, writePending, type Pending } from '../lib/signIn'

export function Login() {
  const user = useSession()
  const [pending, setPendingState] = useState<Pending | null>(readPending)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  // Prośba o dostęp to te same sposoby co logowanie, tylko z imieniem.
  const [asking, setAsking] = useState(false)
  const [name, setName] = useState('')

  const { data: methods } = useQuery({
    queryKey: ['login-methods'],
    queryFn: () => api<{ telegram: boolean; email: boolean }>('login'),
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
    setCode('')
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
    setPending({ kind: 'telegram', startedAt: Date.now(), ...request })
  })

  const sendCode = () => attempt(async () => {
    const address = email.trim()
    const request = await api<{ id: string; key: string }>(asking ? 'request/email' : 'login/email', { email: address, name })
    setPending({ kind: 'email', startedAt: Date.now(), email: address, ...request })
  })

  const verifyCode = () => attempt(async () => {
    if (pending?.kind !== 'email') return
    await api('login/email/verify', { id: pending.id, key: pending.key, code })
    await finish()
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

  const back = (label: string) => (
    <button className="link-btn" style={{ display: 'block', margin: '8px auto 0', fontSize: 13, minHeight: 48 }}
      onClick={() => { setPending(null); setError(null) }}>
      {label}
    </button>
  )

  return (
    <AuthFrame>
      {error && <ErrorNote>{error}</ErrorNote>}

      {pending?.kind === 'telegram' ? (
        <div className="fin">
          <TelegramWait request={pending} onDone={finish}
            onFail={message => { setPending(null); setError(message) }} />
          {back('Zaloguj się inaczej')}
        </div>
      ) : pending?.kind === 'email' ? (
        <div className="fin">
          <div className="card" style={{ padding: 18, textAlign: 'center', marginBottom: 20 }}>
            <div className="t-title" style={{ fontSize: 17, marginBottom: 6 }}>Sprawdź skrzynkę</div>
            <p style={{ color: 'var(--text-2)', fontSize: 13.5, lineHeight: 1.5, margin: 0 }}>
              Jeśli możesz się logować adresem <b style={{ color: 'var(--text)' }}>{pending.email}</b>, kod już do Ciebie leci.
              Nie widzisz go po minucie? <b style={{ color: 'var(--text)' }}>Sprawdź folder ze spamem.</b>
            </p>
          </div>
          <label className="t-label" htmlFor="code" style={{ display: 'block', marginBottom: 8 }}>Kod z e-maila</label>
          <div className="field-wrap" style={{ marginBottom: 14 }}>
            <span className="field-ico"><KeyRound size={18} strokeWidth={1.7} /></span>
            <input
              id="code" className="field" type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="123456"
              value={code}
              onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={e => { if (e.key === 'Enter' && code.length === 6 && !busy) verifyCode() }}
              style={{ letterSpacing: '0.2em', fontSize: 20 }}
            />
          </div>
          <button className="btn btn-primary btn-block" onClick={verifyCode} disabled={busy || code.length !== 6}>
            {busy ? 'Weryfikacja…' : 'Zaloguj się'}
          </button>
          {back('Wyślij nowy kod albo zaloguj się inaczej')}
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

          {methods?.email && (
            <div style={{ marginTop: 26 }}>
              <label className="t-label" htmlFor="email" style={{ display: 'block', marginBottom: 8 }}>Albo kod na e-mail</label>
              <div className="field-wrap" style={{ marginBottom: 10 }}>
                <span className="field-ico"><Mail size={18} strokeWidth={1.7} /></span>
                <input
                  id="email" className="field" type="email" autoComplete="email" placeholder="ty@zbor.pl"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && email.trim() && !blocked) sendCode() }}
                />
              </div>
              <button className="btn btn-ghost btn-block" onClick={sendCode} disabled={blocked || !email.trim()}>
                {asking ? 'Wyślij kod potwierdzający' : 'Wyślij kod logowania'}
              </button>
            </div>
          )}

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
