import { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { browserSupportsWebAuthn } from '@simplewebauthn/browser'
import { KeyRound, Lock, Mail, ScanFace, Send } from 'lucide-react'
import { AuthFrame, ErrorNote } from '../components/AuthFrame'
import { TelegramWait, type TelegramRequest } from '../components/TelegramWait'
import { api, messageOf } from '../lib/api'
import { refreshSession, useSession } from '../lib/session'
import { readPending, signInWithPasskey, writePending, type Pending } from '../lib/signIn'

export function Login() {
  const user = useSession()
  const [pending, setPendingState] = useState<Pending | null>(readPending)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')

  const { data: methods } = useQuery({
    queryKey: ['login-methods'],
    queryFn: () => api<{ telegram: boolean; email: boolean }>('login'),
    staleTime: 0,
  })

  // Kto ma jeszcze ważną sesję, nie powinien oglądać ekranu logowania.
  useEffect(() => { refreshSession() }, [])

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
    await signInWithPasskey()
    await finish()
  })

  const telegram = () => attempt(async () => {
    const request = await api<TelegramRequest>('login/telegram', {})
    setPending({ kind: 'telegram', startedAt: Date.now(), ...request })
  })

  const sendCode = () => attempt(async () => {
    const address = email.trim()
    const request = await api<{ id: string; key: string }>('login/email', { email: address })
    setPending({ kind: 'email', startedAt: Date.now(), email: address, ...request })
  })

  const verifyCode = () => attempt(async () => {
    if (pending?.kind !== 'email') return
    await api('login/email/verify', { id: pending.id, key: pending.key, code })
    await finish()
  })

  if (user) return <Navigate to="/" replace />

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
              Jeśli <b style={{ color: 'var(--text)' }}>{pending.email}</b> jest na liście zaproszonych, kod już do Ciebie leci.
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
          <div style={{ display: 'grid', gap: 10 }}>
            {browserSupportsWebAuthn() && (
              <button className="btn btn-primary btn-block" onClick={passkey} disabled={busy}>
                <ScanFace size={19} strokeWidth={1.7} />
                Face ID, odcisk palca lub PIN
              </button>
            )}
            {methods?.telegram && (
              <button className="btn btn-ghost btn-block" onClick={telegram} disabled={busy}>
                <Send size={18} strokeWidth={1.7} />
                Zaloguj przez Telegram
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
                  onKeyDown={e => { if (e.key === 'Enter' && email.trim() && !busy) sendCode() }}
                />
              </div>
              <button className="btn btn-ghost btn-block" onClick={sendCode} disabled={busy || !email.trim()}>
                Wyślij kod logowania
              </button>
            </div>
          )}

          <div className="hint" style={{ marginTop: 22, justifyContent: 'center', textAlign: 'center', lineHeight: 1.5, width: '100%' }}>
            <Lock size={13} strokeWidth={1.7} style={{ flexShrink: 0 }} />
            Dostęp tylko na zaproszenie od administratora.
          </div>
        </div>
      )}
    </AuthFrame>
  )
}
