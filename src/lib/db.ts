import { PostgrestClient } from '@supabase/postgrest-js'
import { signedOut } from './session'

/**
 * Dane aplikacji. Zapytania idą do naszego serwera, który sprawdza ciasteczko
 * sesji i przekazuje je do PostgREST-a. 401 znaczy, że sesja wygasła albo
 * administrator wylogował to urządzenie.
 */
export const db = new PostgrestClient(`${window.location.origin}/rest/v1`, {
  fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetch(input, init)
    if (response.status === 401) signedOut()
    return response
  },
})
