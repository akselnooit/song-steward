import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Check, X } from 'lucide-react'
import { AuthFrame, ErrorNote } from '../components/AuthFrame'
import { api, messageOf } from '../lib/api'
import { placeOf } from '../lib/connections'
import { refreshSession, useSession } from '../lib/session'
import { Login } from './Login'

const RULES: { can: boolean; text: string }[] = [
  { can: true, text: 'Zobaczy pieśni, nabożeństwa i statystyki całego zespołu.' },
  { can: true, text: 'Może na Twoją prośbę dodać pieśń do planu i założyć nabożeństwo.' },
  { can: false, text: 'Nie zobaczy notatek ani kont i niczego nie usunie.' },
]

/** Zgoda na dostęp dla asystenta AI. Trafia tu przeglądarka odesłana przez program z obsługą MCP. */
export function Connect() {
  const { search } = useLocation()
  const navigate = useNavigate()
  const user = useSession()
  const signedIn = !!user && user !== 'pending'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [answered, setAnswered] = useState<'yes' | 'no' | null>(null)

  useEffect(() => { refreshSession() }, [])

  const { data: program, error: invalid } = useQuery({
    queryKey: ['connect', search],
    queryFn: () => api<{ name: string; host: string }>('connect/check', { query: search }),
    enabled: signedIn, retry: false, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false,
  })

  if (user === undefined) return <div className="app" />
  if (!signedIn) return <Login purpose="Zaloguj się, żeby dać asystentowi AI dostęp do Song Steward." />

  const answer = async (allow: boolean) => {
    setBusy(true)
    setError(null)
    try {
      const { url } = await api<{ url: string }>('connect', { query: search, allow })
      setAnswered(allow ? 'yes' : 'no')
      window.location.assign(url)
    } catch (err) {
      setError(messageOf(err))
    }
    setBusy(false)
  }

  const toApp = (
    <button className="btn btn-ghost btn-block" style={{ marginTop: 10 }} onClick={() => navigate('/', { replace: true })}>Przejdź do aplikacji</button>
  )
  if (invalid) return <AuthFrame><ErrorNote>{messageOf(invalid)}</ErrorNote>{toApp}</AuthFrame>
  if (!program) return <AuthFrame><div className="hint" style={{ justifyContent: 'center' }}>Sprawdzam, kto prosi o dostęp…</div></AuthFrame>
  if (answered) {
    return (
      <AuthFrame>
        <p role="status" style={{ textAlign: 'center', fontSize: 15, lineHeight: 1.5, color: 'var(--text-2)', margin: '0 0 8px' }}>
          {answered === 'yes' ? `${program.name} ma już dostęp. Możesz wrócić do tego programu.` : `${program.name} nie dostał dostępu.`}
        </p>
        {toApp}
      </AuthFrame>
    )
  }

  return (
    <AuthFrame>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="fin">
        <h2 className="t-title" style={{ fontSize: 20, margin: '0 0 6px', textAlign: 'center', overflowWrap: 'anywhere' }}>Dać dostęp: {program.name}?</h2>
        <p style={{ fontSize: 14, color: 'var(--text-2)', lineHeight: 1.5, margin: '0 0 16px', textAlign: 'center' }}>
          Będzie działać na Twoim koncie: <b style={{ color: 'var(--text)' }}>{user.name}</b>.
        </p>
        <div className="card" style={{ padding: '4px 16px', marginBottom: 14 }}>
          <div className="list-rows">
            {RULES.map(({ can, text }) => (
              <div key={text} style={{ display: 'flex', gap: 10, padding: '11px 0', fontSize: 14.5, lineHeight: 1.4 }}>
                <span style={{ flexShrink: 0, marginTop: 1, color: can ? 'var(--accent)' : 'var(--text-3)' }}>
                  {can ? <Check size={16} strokeWidth={2.2} /> : <X size={16} strokeWidth={2.2} />}
                </span>
                {text}
              </div>
            ))}
          </div>
        </div>
        <p style={{ fontSize: 14, color: 'var(--text-2)', lineHeight: 1.5, margin: '0 0 16px' }}>
          Dostęp dostanie: <b style={{ color: 'var(--text)', overflowWrap: 'anywhere' }}>{program.host === 'localhost' ? 'program na tym urządzeniu' : placeOf(program.host)}</b>. Nazwę podał sam program,
          więc zgódź się tylko wtedy, gdy to Ty zaczynasz to połączenie.
        </p>
        <button className="btn btn-primary btn-block" disabled={busy} onClick={() => answer(true)}>Zgadzam się</button>
        <button className="btn btn-ghost btn-block" style={{ marginTop: 10 }} disabled={busy} onClick={() => answer(false)}>Nie zgadzam się</button>
        <p className="hint" style={{ margin: '14px 2px 0', lineHeight: 1.45 }}>
          W Ustawieniach, w „Asystenci AI”, zobaczysz każde użycie i odetniesz dostęp. Użycia widzi też administrator.
        </p>
      </div>
    </AuthFrame>
  )
}
