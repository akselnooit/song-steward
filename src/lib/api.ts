import { signedOut } from './session'

/** Odmowa serwera. `message` jest po polsku i nadaje się do pokazania. */
export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const OFFLINE = 'Brak połączenia z serwerem. Sprawdź internet i spróbuj ponownie.'

export async function api<T = unknown>(path: string, body?: object, method = body ? 'POST' : 'GET'): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, OFFLINE)
  }
  const data = await response.json().catch(() => null) as (T & { error?: string }) | null
  if (!response.ok || !data) {
    if (response.status === 401) signedOut()
    throw new ApiError(response.status, data?.error ?? OFFLINE)
  }
  return data
}

export const messageOf = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Coś poszło nie tak. Spróbuj ponownie.'
