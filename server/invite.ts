// Zaproszenie z wiersza poleceń: pierwszy administrator albo ratunek, gdy nikt nie może się zalogować.
//   node server/invite.ts "Imię Nazwisko"
// Daje tej osobie prawa administratora i nowy link; jeśli nie ma konta, zakłada je.
import { pool } from './db.ts'
import { createInvite } from './invites.ts'
import { createUser } from './users.ts'

const name = process.argv[2]?.trim()
if (!name) {
  console.error('Podaj imię i nazwisko: node server/invite.ts "Imię Nazwisko"')
  process.exit(1)
}
const { rows } = await pool.query('UPDATE auth.users SET is_admin = true, blocked_at = NULL WHERE name = $1 RETURNING id', [name])
let id: string | undefined = rows[0]?.id
if (!id) {
  const leader = await pool.query('SELECT id FROM public.worship_leaders WHERE name = $1 AND auth_user_id IS NULL', [name])
  id = await createUser({ name, email: null, leaderId: leader.rows[0]?.id ?? null }, true)
}
console.log(await createInvite(id))
await pool.end()
