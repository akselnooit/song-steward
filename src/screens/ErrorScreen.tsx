import { useEffect } from 'react'
import { useRouteError } from 'react-router-dom'
import { forgetCopy } from '../lib/offline'

/** Zamiast angielskiego ekranu awarii routera. Dane są na serwerze, więc wystarczy zacząć od nowa. */
export function ErrorScreen() {
  const error = useRouteError()
  useEffect(() => { console.error('[aplikacja]', error) }, [error])

  return (
    <div className="screen" style={{ display: 'grid', placeItems: 'center', padding: 24 }}>
      <div style={{ maxWidth: 320, textAlign: 'center' }}>
        <h1 className="t-title" style={{ fontSize: 24, margin: '0 0 10px' }}>Coś się zepsuło</h1>
        <p style={{ color: 'var(--text-2)', fontSize: 15, lineHeight: 1.5, margin: '0 0 22px' }}>
          Zapisane pieśni i nabożeństwa są bezpieczne. Otwórz aplikację jeszcze raz.
        </p>
        <button className="btn btn-primary btn-block"
          onClick={async () => {
            // Awarię mogła wywołać sama kopia w telefonie. Bez jej usunięcia wracałaby przy każdym otwarciu.
            await Promise.race([forgetCopy(), new Promise(done => setTimeout(done, 1000))])
            window.location.hash = '#/'
            window.location.reload()
          }}>
          Otwórz ponownie
        </button>
      </div>
    </div>
  )
}
