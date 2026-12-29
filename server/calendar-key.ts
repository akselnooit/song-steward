// Wypisuje klucz, którym Aurora podpisuje przesyłki z kalendarzem zboru:
//   docker compose exec web node server/calendar-key.ts
import { calendarKey } from './calendar.ts'
import { pool } from './db.ts'

console.log(calendarKey())
await pool.end()
