import crypto from 'node:crypto'
import pg from 'pg'
import { config } from './config.ts'

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 8 })
// Zerwane bezczynne połączenie (restart bazy) nie może położyć całego serwera.
pool.on('error', err => console.error('[db]', err.message))

export type Db = Pick<pg.PoolClient, 'query'>

export async function transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export const newKey = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url')
export const hashOf = (key: string) => crypto.createHash('sha256').update(key).digest('hex')

/** Naruszenie UNIQUE, np. adres e-mail albo Telegram zajęty przez inne konto. */
export const isDuplicate = (err: unknown) => (err as { code?: string } | null)?.code === '23505'

/** Prośby o logowanie nie mają po co leżeć w bazie po upływie ważności. */
export async function sweep(): Promise<void> {
  await pool.query(`DELETE FROM auth.challenges WHERE created_at < now() - interval '1 hour'`)
  await pool.query(`DELETE FROM auth.telegram_requests WHERE created_at < now() - interval '1 hour'`)
  await pool.query(`DELETE FROM auth.email_codes WHERE created_at < now() - interval '1 day'`)
  await pool.query(`DELETE FROM auth.users WHERE requested_at < now() - interval '30 days'`)
  await pool.query(`DELETE FROM auth.invites WHERE expires_at < now()`)
  await pool.query(`DELETE FROM auth.sessions WHERE last_seen_at < now() - interval '400 days'`)
}
