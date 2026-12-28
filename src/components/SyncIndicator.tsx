import { useState, useEffect } from 'react'
import { useIsMutating, useQueryClient, type Mutation } from '@tanstack/react-query'
import { AlertCircle, CloudOff, X } from 'lucide-react'
import { useOnline } from '../hooks/useOnline'
import { NOTES_MUTATION_KEY } from '../lib/queries/services'
import { isConnectionError } from '../lib/queries/writes'

declare module '@tanstack/react-query' {
  interface Register {
    /** `failed`: co powiedzieć, gdy zapis się nie uda. `retry`: czy można go bezpiecznie powtórzyć przyciskiem. */
    mutationMeta: { failed?: string; retry?: boolean }
  }
}

type AnyMutation = Mutation<unknown, unknown, unknown, unknown>

// Notatki mają własny wskaźnik w narożniku pola. Dwa komunikaty o jednym błędzie
// to szum, a górna pastylka zasłania właśnie ten narożnik.
const isNotes = (m: { options: { mutationKey?: readonly unknown[] } }) =>
  m.options.mutationKey?.[0] === NOTES_MUTATION_KEY[0]

/**
 * Pasek „zapisywanie" i komunikat o nieudanym zapisie. „Zapisano" celowo nie
 * istnieje: potwierdzeniem jest sama zmiana na ekranie. Nieudane zapisy zostają
 * na liście do czasu decyzji, bo późniejszy udany zapis ich nie naprawia.
 */
export function SyncIndicator() {
  const qc = useQueryClient()
  const isMutating = useIsMutating({ predicate: m => !isNotes(m) })
  const [failed, setFailed] = useState<AnyMutation[]>([])
  const [slow, setSlow] = useState(false)
  const online = useOnline()

  useEffect(() => qc.getMutationCache().subscribe(event => {
    if (event.type !== 'updated' || event.action.type !== 'error' || isNotes(event.mutation)) return
    const mutation = event.mutation as AnyMutation
    setFailed(list => list.includes(mutation) ? list : [...list, mutation])
  }), [qc])

  // 400 ms progu: krótkie zapisy kończą się, zanim cokolwiek mrugnie.
  const busy = isMutating > 0
  useEffect(() => {
    if (!busy) return setSlow(false)
    const timer = setTimeout(() => setSlow(true), 400)
    return () => clearTimeout(timer)
  }, [busy])

  if (failed.length > 0) {
    const last = failed[failed.length - 1]
    const again = failed.filter(m => m.options.meta?.retry && isConnectionError(m.state.error))
    const retry = () => {
      setFailed([])
      for (const m of again) {
        // Błąd kolejnej próby wróci tu przez subskrypcję wyżej.
        qc.getMutationCache().build(qc, m.options).execute(m.state.variables).catch(() => {})
      }
    }
    return (
      <div className="sync-error" role="alert">
        <AlertCircle size={16} strokeWidth={2} />
        <span>{failed.length > 1 ? `Nie zapisano zmian: ${failed.length}` : last.options.meta?.failed ?? 'Nie zapisano'}</span>
        {again.length > 0 && <button className="sync-retry" onClick={retry}>Ponów</button>}
        <button className="sync-close" aria-label="Zamknij komunikat" onClick={() => setFailed([])}>
          <X size={16} strokeWidth={2} />
        </button>
      </div>
    )
  }

  // Czekające zmiany są tylko w pamięci otwartej aplikacji, więc trzeba uprzedzić, zanim ktoś ją zamknie.
  if (!online) {
    return (
      <div className={`offline-pill${isMutating ? ' waiting-writes' : ''}`} role="status">
        <CloudOff size={16} strokeWidth={2} />
        {isMutating ? `Brak zasięgu. Nie zamykaj, zmiany czekają: ${isMutating}` : 'Brak zasięgu, widzisz zapisaną kopię'}
      </div>
    )
  }

  return slow ? <div className="sync-bar" role="status" aria-label="Zapisywanie" /> : null
}
