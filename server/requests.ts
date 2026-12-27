import { z } from 'zod'
import { tell } from './bot.ts'
import { config } from './config.ts'
import { pool, type Db } from './db.ts'
import { Refusal } from './errors.ts'
import { sendWelcome } from './email.ts'

// Prośba o dostęp: ktoś sam zakłada konto, a administrator decyduje w Telegramie
// albo w Ustawieniach. Do tego czasu konto niczego nie otwiera.

/** Tylko to, co bywa w imionach: nazwa trafia do wiadomości, więc nie może udawać linku ani polecenia. */
export const personName = z.string().trim().min(2).max(60).regex(/^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u)

const MAX_OPEN = 10

export async function refuseWhenFull(db: Db = pool): Promise<void> {
  const { rows } = await db.query('SELECT count(*)::int AS open FROM auth.users WHERE requested_at IS NOT NULL')
  if (rows[0].open >= MAX_OPEN) throw new Refusal(429, 'Zbyt wiele próśb czeka już na akceptację. Napisz do administratora.')
}

interface NewRequest { id?: string; name: string; email?: string; telegramId?: string; telegramName?: string | null }

export async function createRequest(db: Db, r: NewRequest): Promise<string> {
  await refuseWhenFull(db)
  const { rows } = await db.query(
    `INSERT INTO auth.users (id, name, email, telegram_id, telegram_name, requested_at)
     VALUES (coalesce($1, gen_random_uuid()), $2, $3, $4, $5, now()) RETURNING id`,
    [r.id ?? null, r.name, r.email ?? null, r.telegramId ?? null, r.telegramName ?? null])
  return rows[0].id
}

export async function announceRequest(id: string, device: string): Promise<void> {
  const { rows: [user] } = await pool.query('SELECT name, email, telegram_id, telegram_name FROM auth.users WHERE id = $1', [id])
  if (!user) return
  const method = user.telegram_id ? `Telegram ${user.telegram_name ?? ''}`.trim() : user.email ? `e-mail ${user.email}` : 'klucz (Face ID lub podobny)'
  const { rows: admins } = await pool.query('SELECT telegram_id FROM auth.users WHERE is_admin AND blocked_at IS NULL AND telegram_id IS NOT NULL')
  await Promise.all(admins.map(a => tell(a.telegram_id,
    `Prośba o dostęp do Song Steward\n\nImię: ${user.name}\nLogowanie: ${method}\nUrządzenie: ${device}\n\nImię wpisała ta osoba sama. Jeśli jej nie znasz, odrzuć.`,
    [{ text: 'Zaakceptuj', callback_data: `approve:${id}` }, { text: 'Odrzuć', callback_data: `reject:${id}` }])))
}

/** Zwraca imię, a `null`, gdy ktoś zdecydował wcześniej. */
export async function decide(id: string, approve: boolean): Promise<string | null> {
  const { rows: [user] } = await pool.query(approve
    ? 'UPDATE auth.users SET requested_at = NULL WHERE id = $1 AND requested_at IS NOT NULL RETURNING name, email, telegram_id'
    : 'DELETE FROM auth.users WHERE id = $1 AND requested_at IS NOT NULL RETURNING name, email, telegram_id', [id])
  if (!user) return null
  if (approve && user.telegram_id) {
    await tell(user.telegram_id, 'Masz już dostęp do Song Steward.', [{ text: 'Otwórz Song Steward', url: config.publicUrl }])
  } else if (approve && user.email) sendWelcome(user.email)
  return user.name
}

export async function isAdminTelegram(telegramId: string): Promise<boolean> {
  const { rowCount } = await pool.query('SELECT 1 FROM auth.users WHERE telegram_id = $1 AND is_admin AND blocked_at IS NULL', [telegramId])
  return !!rowCount
}
