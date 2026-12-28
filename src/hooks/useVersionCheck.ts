import { useEffect, useState } from 'react'

// Porównuje __BUILD_ID__ wkompilowany w działający bundle z buildId w version.json.
// Sprawdza przy starcie i przy każdym powrocie do aplikacji. Nie przeładowuje samo:
// robi to dopiero tapnięcie w baner.
//
// Pliki aplikacji trzyma w telefonie `sw.js`, więc baner czeka, aż nowa wersja będzie
// pobrana w całości. Wtedy „Odśwież" działa od razu, także przy słabym zasięgu.
//
// Pierwsze `controllerchange` w nowo otwartej aplikacji może być samym włączeniem `sw.js`,
// a nie zmianą wersji, stąd `controlled`.
let controlled = !!navigator.serviceWorker?.controller
let replaced = false
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  replaced ||= controlled
  controlled = true
})

async function newVersionReady(): Promise<boolean> {
  const registration = await navigator.serviceWorker?.getRegistration()
  // Brak własnych plików: nowa wersja włączyła się wcześniej i już je skasowała.
  if (!registration || replaced || !(await caches.has(`ss-${__BUILD_ID__}`))) return true
  registration.update().catch(() => {})   // gdy się pobierze i włączy, `controllerchange` sprawdzi jeszcze raz
  return false
}

export function useVersionCheck(): boolean {
  const [updateAvailable, setUpdateAvailable] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function check() {
      if (cancelled || updateAvailable) return
      try {
        const url = `${import.meta.env.BASE_URL}version.json?t=${Date.now()}`
        const res = await fetch(url, { cache: 'no-store' })
        if (!res.ok) return
        const data = (await res.json()) as { buildId?: string }
        if (!data.buildId || data.buildId === __BUILD_ID__) return
        if (await newVersionReady() && !cancelled) setUpdateAvailable(true)
      } catch {
        // offline albo brak pliku (np. dev server) — cicho ignoruj
      }
    }

    check() // przy starcie

    const onVisible = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', check)
    navigator.serviceWorker?.addEventListener('controllerchange', check)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', check)
      navigator.serviceWorker?.removeEventListener('controllerchange', check)
    }
    // updateAvailable w deps: po wykryciu przestajemy odpytywać (check() zwraca wcześnie)
  }, [updateAvailable])

  return updateAvailable
}
