import { isDuplicate, pool, transaction, type Db } from './db.ts'
import { Refusal } from './errors.ts'

export interface UserInput { name: string; email: string | null; leaderId: string | null }

export async function listUsers() {
  const { rows } = await pool.query(`
    SELECT u.id, u.name, u.email, u.is_admin AS "isAdmin", u.blocked_at IS NOT NULL AS blocked, u.requested_at AS "requestedAt",
           u.telegram_id IS NOT NULL AS telegram, l.id AS "leaderId", l.name AS "leaderName",
           (SELECT count(*)::int FROM auth.passkeys p WHERE p.user_id = u.id) AS passkeys,
           (SELECT count(*)::int FROM auth.sessions s WHERE s.user_id = u.id) AS sessions,
           (SELECT max(s.last_seen_at) FROM auth.sessions s WHERE s.user_id = u.id) AS "lastSeenAt",
           (SELECT i.expires_at FROM auth.invites i WHERE i.user_id = u.id AND i.expires_at > now()) AS "inviteExpiresAt"
      FROM auth.users u LEFT JOIN public.worship_leaders l ON l.auth_user_id = u.id
     ORDER BY u.requested_at IS NULL, u.name`)
  return rows
}

async function linkLeader(db: Db, userId: string, leaderId: string | null) {
  await db.query('UPDATE public.worship_leaders SET auth_user_id = NULL WHERE auth_user_id = $1 AND id IS DISTINCT FROM $2', [userId, leaderId])
  if (!leaderId) return
  const { rowCount } = await db.query(
    'UPDATE public.worship_leaders SET auth_user_id = $1 WHERE id = $2 AND (auth_user_id IS NULL OR auth_user_id = $1)', [userId, leaderId])
  if (!rowCount) throw new Refusal(409, 'Ten prowadzący ma już inne konto.')
}

function refuseDuplicate(err: unknown): never {
  throw isDuplicate(err) ? new Refusal(409, 'Ten adres e-mail ma już inne konto.') : err
}

export function createUser({ name, email, leaderId }: UserInput, isAdmin = false): Promise<string> {
  return transaction(async tx => {
    const { rows } = await tx.query('INSERT INTO auth.users (name, email, is_admin) VALUES ($1, $2, $3) RETURNING id', [name, email, isAdmin])
    await linkLeader(tx, rows[0].id, leaderId)
    return rows[0].id as string
  }).catch(refuseDuplicate)
}

export function updateUser(id: string, { name, email, leaderId }: UserInput): Promise<void> {
  return transaction(async tx => {
    const { rowCount } = await tx.query('UPDATE auth.users SET name = $2, email = $3 WHERE id = $1', [id, name, email])
    if (!rowCount) throw new Refusal(404, 'Nie ma takiego użytkownika.')
    await linkLeader(tx, id, leaderId)
  }).catch(refuseDuplicate)
}

export async function setBlocked(id: string, blocked: boolean): Promise<void> {
  await transaction(async tx => {
    await tx.query('UPDATE auth.users SET blocked_at = CASE WHEN $2 THEN now() END WHERE id = $1', [id, blocked])
    if (blocked) {
      await tx.query('DELETE FROM auth.sessions WHERE user_id = $1', [id])
      await tx.query('DELETE FROM auth.invites WHERE user_id = $1', [id])
    }
  })
}

export async function loginMethods(id: string) {
  const { rows } = await pool.query('SELECT email, telegram_id, telegram_name FROM auth.users WHERE id = $1', [id])
  const passkeys = await pool.query(
    `SELECT id, device, created_at AS "createdAt" FROM auth.passkeys WHERE user_id = $1 ORDER BY created_at`, [id])
  return {
    email: rows[0].email as string | null,
    telegram: rows[0].telegram_id ? { name: rows[0].telegram_name as string | null } : null,
    passkeys: passkeys.rows as { id: string; device: string; createdAt: string }[],
  }
}
