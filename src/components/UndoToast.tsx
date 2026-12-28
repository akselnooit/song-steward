import { useCallback, useEffect, useRef, useState } from 'react'
import { Undo2 } from 'lucide-react'

export interface Undoable { text: string; undo?: () => void }

/** Ostatnia czynność z możliwością cofnięcia. Znika sama po 8 s, a bez cofania po 2,5 s. */
export function useUndoToast() {
  const [last, setLast] = useState<Undoable | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stop = () => { if (timer.current) clearTimeout(timer.current) }
  useEffect(() => stop, [])

  const show = useCallback((next: Undoable | null) => {
    stop()
    setLast(next)
    if (next) timer.current = setTimeout(() => setLast(null), next.undo ? 8000 : 2500)
  }, [])
  return [last, show] as const
}

export function UndoToast({ last, onClose }: { last: Undoable | null; onClose: () => void }) {
  if (!last) return null
  return (
    <div className={`undo-toast${last.undo ? '' : ' plain'}`} role="status">
      <span>{last.text}</span>
      {last.undo && (
        <button onClick={() => { last.undo!(); onClose() }}>
          <Undo2 size={16} strokeWidth={2} /> Cofnij
        </button>
      )}
    </div>
  )
}
