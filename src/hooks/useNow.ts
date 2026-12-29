import { useEffect, useState } from 'react'
import { todayStr } from '../lib/dates'

const read = () => {
  const d = new Date()
  return { date: todayStr(), time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
}

/** Bieżąca data i godzina z dokładnością do minuty. Po powrocie do aplikacji odświeża się od razu. */
export function useNow() {
  const [now, setNow] = useState(read)
  useEffect(() => {
    const tick = () => setNow(old => {
      const next = read()
      return next.date === old.date && next.time === old.time ? old : next
    })
    const timer = setInterval(tick, 15_000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick) }
  }, [])
  return now
}
