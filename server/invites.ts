import { config } from './config.ts'
import { hashOf, newKey, pool, type Db } from './db.ts'
import { Refusal } from './errors.ts'

const INVALID = 'To zaproszenie wygasło albo zostało już użyte. Poproś administratora o nowe.'

/** Nowe zaproszenie unieważnia poprzednie. Klucz jest po `#`, więc nie trafia do logów serwerów po drodze. */
export async function createInvite(userId: string): Promise<string> {
  const key = newKey()
  await pool.query(
    `INSERT INTO auth.invites (key_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '7 days')
     ON CONFLICT (user_id) DO UPDATE SET key_hash = excluded.key_hash, expires_at = excluded.expires_at`,
    [hashOf(key), userId],
  )
  return `${config.publicUrl}/#/invite/${key}`
}

export async function invitedUser(key: string): Promise<{ id: string; name: string }> {
  const { rows } = await pool.query(
    `SELECT u.id, u.name FROM auth.invites i JOIN auth.users u ON u.id = i.user_id
      WHERE i.key_hash = $1 AND i.expires_at > now() AND u.blocked_at IS NULL`,
    [hashOf(key)],
  )
  if (!rows[0]) throw new Refusal(404, INVALID)
  return rows[0]
}

/** Zużywa zaproszenie. Z dwóch równoczesnych prób uda się tylko jedna. */
export async function consumeInvite(db: Db, keyHash: string, userId: string): Promise<void> {
  const { rowCount } = await db.query(
    'DELETE FROM auth.invites WHERE key_hash = $1 AND user_id = $2 AND expires_at > now()', [keyHash, userId])
  if (!rowCount) throw new Refusal(404, INVALID)
}
