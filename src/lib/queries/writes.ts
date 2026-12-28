/**
 * Czy błąd zapisu wygląda na zerwane połączenie. Odmowa bazy ma swój kod
 * (np. `23505`), a brak sieci i przerwa w działaniu serwera nie mają żadnego.
 */
export const isConnectionError = (err: unknown) => !(err as { code?: string } | null)?.code

/** Dwie ciche próby, zanim ktokolwiek zobaczy błąd. Odmowy bazy nie ma po co powtarzać. */
export const quietRetry = {
  retry: (failures: number, err: unknown) => failures < 2 && isConnectionError(err),
  retryDelay: (attempt: number) => (attempt === 0 ? 1000 : 3000),
}
