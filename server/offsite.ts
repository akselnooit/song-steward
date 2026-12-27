// Wysyła kopię bazy ze standardowego wejścia na Dysk Google. Uruchamia to `backup.sh` w nocy:
//   docker compose exec -T web node server/offsite.ts 2027-01-31 < kopia.sql.gz
import { buffer } from 'node:stream/consumers'
import { tell } from './bot.ts'
import { pool } from './db.ts'
import { uploadBackup } from './drive.ts'

const date = process.argv[2] ?? ''
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Podaj datę: node server/offsite.ts RRRR-MM-DD < plik')
const dump = await buffer(process.stdin)

try {
  if (dump.length < 1000) throw new Error('Kopia bazy jest pusta')
  console.log(await uploadBackup(dump, date) ? `Kopia ${date} jest na Dysku Google` : 'Dysk Google nie jest połączony, kopia zostaje tylko tutaj')
} catch (err) {
  const message = (err as Error).message
  console.error('[kopie]', message)
  await pool.query('INSERT INTO auth.backups (error) VALUES ($1)', [message])
  const { rows } = await pool.query('SELECT telegram_id FROM auth.users WHERE is_admin AND telegram_id IS NOT NULL')
  await Promise.all(rows.map(r => tell(r.telegram_id, `Kopia zapasowa Song Steward nie dotarła na Dysk Google.\n\n${message}\n\nKopia na serwerze jest zrobiona.`)))
  process.exitCode = 1
} finally {
  await pool.end()
}
