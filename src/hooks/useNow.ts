import { useEffect, useState } from 'react'
import { nowLocal } from '../lib/dates'

/** Bieżąca data i godzina z dokładnością do minuty. Po powrocie do aplikacji odświeża się od razu. */
export function useNow() {
  const [now, setNow] = useState(nowLocal)
  useEffect(() => {
    const tick = () => setNow(old => {
      const next = nowLocal()
      return next.date === old.date && next.time === old.time ? old : next
    })
    const timer = setInterval(tick, 15_000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick) }
  }, [])
  return now
}
