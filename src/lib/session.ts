import { useSyncExternalStore } from 'react'

export interface SessionUser {
  id: string
  name: string
  isAdmin: boolean
  leader: { id: string; name: string } | null
}

// `undefined` = jeszcze nie wiadomo, `null` = niezalogowany, `pending` = czeka na akceptację administratora.
type State = SessionUser | 'pending' | null | undefined

/**
 * Właściwa sesja to ciasteczko, którego JavaScript nie widzi. Tutaj leży tylko
 * kopia „kto to jest", żeby aplikacja otwierała się od razu, bez czekania na
 * serwer. Niczego nie autoryzuje: bez ciasteczka serwer i tak odmówi.
 */
const KEY = 'ss-user'

function readCopy(): State {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? undefined
  } catch {
    return undefined
  }
}

let state: State = readCopy()
const listeners = new Set<() => void>()

const idOf = (s: State) => s && s !== 'pending' ? s.id : null
let onLeave = () => {}
/** Wylogowanie albo inne konto: dane poprzedniej osoby nie mogą zostać w telefonie. */
export const whenUserLeaves = (work: () => void) => { onLeave = work }

function set(next: State) {
  const left = idOf(state) !== null && idOf(state) !== idOf(next)
  state = next
  if (left) onLeave()
  try {
    if (next && next !== 'pending') localStorage.setItem(KEY, JSON.stringify(next))
    else localStorage.removeItem(KEY)
  } catch { /* tryb prywatny: działamy bez kopii */ }
  listeners.forEach(l => l())
}

export const signedOut = () => { if (state !== null) set(null) }

/** Pyta serwer, kto jest zalogowany. Brak sieci to nie wylogowanie: zostaje kopia. */
export async function refreshSession(): Promise<void> {
  try {
    const response = await fetch('/api/me', { cache: 'no-store' })
    if (!response.ok) throw new Error()
    const { user, pending } = await response.json()
    set(pending ? 'pending' : user)
  } catch {
    if (state === undefined) set(null)
  }
}

export function useSession(): State {
  return useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l) }, () => state)
}
