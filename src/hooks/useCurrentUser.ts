import { useSession } from '../lib/session'

/** Zalogowana osoba i prowadzący, z którym połączył ją administrator. */
export function useCurrentUser() {
  const user = useSession() ?? null
  return { user, leader: user?.leader ?? null }
}
