import { useSession } from '../lib/session'

/** Zalogowana osoba i prowadzący, z którym połączył ją administrator. */
export function useCurrentUser() {
  const session = useSession()
  const user = session && session !== 'pending' ? session : null
  return { user, leader: user?.leader ?? null }
}
