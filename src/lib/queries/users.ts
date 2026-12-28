import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api'
import { qk } from './keys'

export interface AppUser {
  id: string
  name: string
  isAdmin: boolean
  blocked: boolean
  /** Data prośby o dostęp; `null` = konto już przyjęte. */
  requestedAt: string | null
  telegram: boolean
  /** Nazwa wpisana z góry; znika po pierwszym logowaniu, gdy konto jest już połączone. */
  telegramUsername: string | null
  passkeys: number
  sessions: number
  lastSeenAt: string | null
  inviteExpiresAt: string | null
  leaderId: string | null
  leaderName: string | null
}

export interface UserInput { name: string; telegramUsername: string | null; leaderId: string | null }

export function useUsers(enabled: boolean) {
  return useQuery({ queryKey: qk.users(), queryFn: () => api<AppUser[]>('users'), enabled, staleTime: 0 })
}

// Bez optymistycznego UI: to rzadkie operacje na dostępie, więc ekran ma pokazywać
// wyłącznie to, co serwer naprawdę potwierdził.
function useUserMutation<T, R = unknown>(mutationFn: (input: T) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn,
    onSettled: () => {
      qc.invalidateQueries({ queryKey: qk.users() })
      qc.invalidateQueries({ queryKey: qk.worshipLeaders() })
    },
  })
}

export const useCreateUser = () => useUserMutation((input: UserInput) => api<{ id: string; inviteUrl: string | null }>('users', input))
export const useUpdateUser = () => useUserMutation(({ id, ...input }: UserInput & { id: string }) => api(`users/${id}`, input, 'PUT'))
export const useInviteUser = () => useUserMutation((id: string) => api<{ inviteUrl: string }>(`users/${id}/invite`, {}))
export const useBlockUser = () => useUserMutation(({ id, blocked }: { id: string; blocked: boolean }) => api(`users/${id}/block`, { blocked }))
export const useDecideUser = () => useUserMutation(({ id, approve }: { id: string; approve: boolean }) => api(`users/${id}/decide`, { approve }))
export const useLogoutUser = () => useUserMutation((id: string) => api(`users/${id}/logout`, {}))
export const useDeleteUser = () => useUserMutation((id: string) => api(`users/${id}`, undefined, 'DELETE'))
