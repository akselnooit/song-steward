import { useEffect, useRef, useState } from 'react'
import { Send } from 'lucide-react'
import { api, messageOf, ApiError } from '../lib/api'

export interface TelegramRequest { id: string; key: string; code: string; url: string }

type State = 'waiting' | 'confirmed' | 'refused' | 'expired' | 'unknown' | 'taken'

const FAILED: Partial<Record<State, string>> = {
  refused: 'Logowanie odrzucono w Telegramie.',
  expired: 'Prośba wygasła. Zacznij jeszcze raz.',
  unknown: 'To konto Telegram nie jest połączone z żadnym użytkownikiem. Jeśli nie masz jeszcze konta, wybierz „Poproś o dostęp”.',
  taken: 'To konto Telegram jest już połączone z innym użytkownikiem.',
}

/** Czeka na „Tak, to ja" w Telegramie i melduje wynik. */
export function TelegramWait({ request, onDone, onFail }: {
  request: TelegramRequest
  onDone: () => void
  onFail: (message: string) => void
}) {
  const [offline, setOffline] = useState<string | null>(null)
  const done = useRef(onDone)
  const fail = useRef(onFail)
  done.current = onDone
  fail.current = onFail

  useEffect(() => {
    let stopped = false
    let busy = false
    const check = async () => {
      if (stopped || busy || document.hidden) return
      busy = true
      try {
        const { state } = await api<{ state: State }>('telegram/answer', { id: request.id, key: request.key })
        if (stopped) return
        setOffline(null)
        if (state === 'waiting') return
        stopped = true
        if (state === 'confirmed') done.current()
        else fail.current(FAILED[state] ?? 'Nie udało się. Zacznij jeszcze raz.')
      } catch (err) {
        if (stopped) return
        // Chwilowy brak sieci nie przekreśla prośby, odmowa serwera tak.
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          stopped = true
          fail.current(err.message)
        } else setOffline(messageOf(err))
      } finally {
        busy = false
      }
    }
    check()
    const timer = window.setInterval(check, 2000)
    document.addEventListener('visibilitychange', check)
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [request.id, request.key])

  return (
    <div className="card" style={{ padding: 18, textAlign: 'center' }}>
      <div className="t-title" style={{ fontSize: 17, marginBottom: 6 }}>Potwierdź w Telegramie</div>
      <p style={{ color: 'var(--text-2)', fontSize: 13.5, lineHeight: 1.5, margin: '0 0 12px' }}>
        Otwórz czat z botem, naciśnij <b style={{ color: 'var(--text)' }}>Start</b> i sprawdź, czy pokazuje ten numer:
      </p>
      <div className="t-mono" style={{ fontSize: 32, fontWeight: 700, letterSpacing: '0.12em', color: 'var(--accent)', marginBottom: 14 }}>
        {request.code}
      </div>
      <a className="btn btn-primary btn-block" href={request.url} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
        <Send size={17} strokeWidth={1.7} />
        Otwórz Telegram
      </a>
      <div className="hint" role="status" style={{ marginTop: 12, justifyContent: 'center' }}>
        {offline ?? 'Czekam na potwierdzenie. Potem wróć tutaj.'}
      </div>
    </div>
  )
}
