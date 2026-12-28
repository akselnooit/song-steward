import { useOnline } from '../../hooks/useOnline'

/** Zamiast „Brak…", gdy danych jeszcze nie ma. „Brak" ma znaczyć, że naprawdę nic nie ma. */
export function Waiting() {
  const online = useOnline()
  return (
    <div role="status" className="waiting">
      {online ? 'Wczytuję…' : 'Brak zasięgu. Tej listy nie ma jeszcze w telefonie.'}
    </div>
  )
}
