import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { browserSupportsWebAuthn } from '@simplewebauthn/browser'
import { KeyRound, Mail, ScanFace, Send, X } from 'lucide-react'
import { Sheet } from './ui'
import { TelegramWait, type TelegramRequest } from './TelegramWait'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { api, messageOf } from '../lib/api'
import { addPasskey } from '../lib/signIn'

interface Methods {
  email: string | null
  telegram: { name: string | null } | null
  passkeys: { id: string; device: string; createdAt: string }[]
}

const day = (iso: string) => new Date(iso).toLocaleDateString('pl-PL')

/** Własne konto: kto jest zalogowany i jakimi sposobami może się logować. */
export function AccountCard() {
  const { user } = useCurrentUser()
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [request, setRequest] = useState<TelegramRequest | null>(null)
  const { data } = useQuery({ queryKey: ['account'], queryFn: () => api<Methods>('account') })
  const { data: methods } = useQuery({
    queryKey: ['login-methods'],
    queryFn: () => api<{ telegram: boolean; email: boolean }>('login'),
  })

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch (err) {
      setError(messageOf(err))
    }
    setBusy(false)
    qc.invalidateQueries({ queryKey: ['account'] })
  }

  const row = (key: string, icon: React.ReactNode, title: string, sub: string, onRemove?: () => void) => (
    <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 8px 8px 14px', minHeight: 56 }}>
      <span style={{ color: 'var(--text-2)', display: 'grid' }}>{icon}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14.5, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>
        <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>{sub}</div>
      </div>
      {onRemove && (
        <button className="icon-btn" aria-label={`Usuń: ${title}`} disabled={busy} onClick={onRemove}
          style={{ width: 48, height: 48, background: 'none', border: 'none', boxShadow: 'none' }}>
          <X size={16} strokeWidth={1.7} />
        </button>
      )}
    </div>
  )

  return (
    <>
      <div className="card" style={{ overflow: 'hidden' }}>
        <div style={{ padding: '13px 14px', borderBottom: '1px solid var(--border)' }}>
          <div style={{ fontWeight: 600, fontSize: 15 }}>{user?.name}</div>
          <div className="count-line">{user?.isAdmin ? 'Administrator' : 'Sposoby logowania'}</div>
        </div>
        <div className="list-rows">
          {data?.passkeys.map(p => row(p.id, <KeyRound size={17} strokeWidth={1.7} />, `Klucz: ${p.device}`, `Dodany ${day(p.createdAt)}`,
            () => run(() => api(`account/passkey/${encodeURIComponent(p.id)}`, undefined, 'DELETE'))))}
          {data?.telegram && row('telegram', <Send size={17} strokeWidth={1.7} />, 'Telegram', data.telegram.name ?? 'Połączony',
            () => run(() => api('account/telegram', undefined, 'DELETE')))}
          {data?.email && row('email', <Mail size={17} strokeWidth={1.7} />, data.email,
            methods?.email ? 'Kod na e-mail' : 'Wysyłka kodów jest wyłączona')}
        </div>
      </div>
      {error && <p role="alert" style={{ color: 'var(--danger)', fontSize: 13, margin: '10px 0 0' }}>{error}</p>}
      <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
        {browserSupportsWebAuthn() && (
          <button className="btn btn-ghost btn-block" disabled={busy} onClick={() => run(() => addPasskey())}>
            <ScanFace size={18} strokeWidth={1.7} />
            Dodaj Face ID lub odcisk palca
          </button>
        )}
        {methods?.telegram && data && !data.telegram && (
          <button className="btn btn-ghost btn-block" disabled={busy}
            onClick={() => run(async () => setRequest(await api<TelegramRequest>('account/telegram', {})))}>
            <Send size={17} strokeWidth={1.7} />
            Połącz Telegram
          </button>
        )}
      </div>
      <Sheet open={!!request} onClose={() => setRequest(null)}>
        {request && (
          <TelegramWait request={request}
            onDone={() => { setRequest(null); qc.invalidateQueries({ queryKey: ['account'] }) }}
            onFail={message => { setRequest(null); setError(message) }} />
        )}
      </Sheet>
    </>
  )
}
