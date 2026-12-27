import { startAuthentication, startRegistration, WebAuthnError } from '@simplewebauthn/browser'
import { api, ApiError } from './api'

type Json = Parameters<typeof startAuthentication>[0]['optionsJSON']
type RegJson = Parameters<typeof startRegistration>[0]['optionsJSON']

/** Zamknięcie okienka Face ID to decyzja, nie awaria, ale trzeba powiedzieć, co dalej. */
function explain(err: unknown): never {
  if (err instanceof ApiError) throw err
  const name = (err as Error | null)?.name
  if (err instanceof WebAuthnError && err.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') {
    throw new ApiError(0, 'To urządzenie ma już zapisany klucz do tego konta.')
  }
  if (name === 'NotAllowedError' || name === 'AbortError') {
    throw new ApiError(0, 'Przerwano albo na tym urządzeniu nie ma klucza. Spróbuj ponownie lub wybierz inny sposób.')
  }
  throw new ApiError(0, 'Ta przeglądarka nie obsługuje kluczy. Otwórz stronę w Safari lub Chrome.')
}

export async function signInWithPasskey(): Promise<void> {
  const optionsJSON = await api<Json>('login/passkey/options', {})
  const response = await startAuthentication({ optionsJSON }).catch(explain)
  await api('login/passkey', { response })
}

/** Z zaproszeniem zakłada klucz i loguje; bez niego dodaje klucz do zalogowanego konta. */
export async function addPasskey(invite?: string): Promise<void> {
  const optionsJSON = await api<RegJson>('account/passkey/options', { invite })
  const response = await startRegistration({ optionsJSON }).catch(explain)
  await api('account/passkey', { invite, response })
}

/** Zakłada klucz do nowego konta, które czeka potem na akceptację administratora. */
export async function requestWithPasskey(name: string): Promise<void> {
  const optionsJSON = await api<RegJson>('request/passkey/options', { name })
  const response = await startRegistration({ optionsJSON }).catch(explain)
  await api('request/passkey', { response })
}

// ── Rozpoczęte logowanie ─────────────────────────────────────────
// iPhone potrafi ubić aplikację w tle, gdy ktoś przechodzi do Telegrama albo
// poczty. Zapamiętana prośba pozwala po powrocie dokończyć zamiast zaczynać od nowa.

export type Pending =
  | { kind: 'telegram'; id: string; key: string; code: string; url: string; startedAt: number }
  | { kind: 'email'; id: string; key: string; email: string; startedAt: number }

const VALID_MS = 10 * 60 * 1000
const STORAGE = 'ss-sign-in'

export function readPending(): Pending | null {
  try {
    const pending = JSON.parse(localStorage.getItem(STORAGE) ?? 'null') as Pending | null
    if (pending && Date.now() - pending.startedAt < VALID_MS) return pending
  } catch { /* uszkodzony wpis traktujemy jak brak */ }
  return null
}

export function writePending(pending: Pending | null) {
  try {
    if (pending) localStorage.setItem(STORAGE, JSON.stringify(pending))
    else localStorage.removeItem(STORAGE)
  } catch { /* tryb prywatny: bez wznawiania */ }
}
