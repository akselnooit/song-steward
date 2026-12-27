import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { isSecure } from './config.ts'
import { hashOf, newKey, pool, type Db } from './db.ts'
import { Refusal } from './errors.ts'

// `__Host-` każe przeglądarce odrzucić ciasteczko ustawione spoza tego hosta;
// działa tylko z HTTPS, więc lokalnie nazwa jest zwykła.
const COOKIE = isSecure ? '__Host-ss_session' : 'ss_session'
const MAX_AGE = 60 * 60 * 24 * 400   // najdłużej, na ile pozwalają przeglądarki

export interface SessionUser {
  id: string
  name: string
  isAdmin: boolean
  leader: { id: string; name: string } | null
}

/** Nazwa urządzenia do listy w ustawieniach. */
export function deviceOf(c: Context): string {
  const ua = c.req.header('user-agent') ?? ''
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Windows/.test(ua)) return 'Windows'
  if (/Macintosh/.test(ua)) return 'Mac'
  return 'Inne urządzenie'
}

function setSessionCookie(c: Context, key: string) {
  setCookie(c, COOKIE, key, { httpOnly: true, secure: isSecure, sameSite: 'Lax', path: '/', maxAge: MAX_AGE })
}

export async function startSession(c: Context, userId: string, db: Db = pool): Promise<void> {
  const { rows } = await db.query('SELECT blocked_at FROM auth.users WHERE id = $1', [userId])
  if (!rows[0] || rows[0].blocked_at) throw new Refusal(403, 'To konto jest zablokowane. Skontaktuj się z administratorem.')
  const key = newKey()
  await db.query('INSERT INTO auth.sessions (key_hash, user_id, device) VALUES ($1, $2, $3)', [hashOf(key), userId, deviceOf(c)])
  setSessionCookie(c, key)
}

export async function endSession(c: Context): Promise<void> {
  const key = getCookie(c, COOKIE)
  deleteCookie(c, COOKIE, { path: '/', secure: isSecure })
  if (key) await pool.query('DELETE FROM auth.sessions WHERE key_hash = $1', [hashOf(key)])
}

/** Zalogowany, czekający na akceptację albo nikt. Konto oczekujące ma sesję, ale ona niczego nie otwiera. */
export async function sessionState(c: Context): Promise<SessionUser | 'pending' | null> {
  const key = getCookie(c, COOKIE)
  if (!key) return null
  const hash = hashOf(key)
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.is_admin, u.requested_at IS NOT NULL AS pending, l.id AS leader_id, l.name AS leader_name,
            s.last_seen_at < now() - interval '1 hour' AS stale
       FROM auth.sessions s
       JOIN auth.users u ON u.id = s.user_id
       LEFT JOIN public.worship_leaders l ON l.auth_user_id = u.id
      WHERE s.key_hash = $1 AND u.blocked_at IS NULL`,
    [hash],
  )
  const row = rows[0]
  if (!row) return null
  if (row.pending) return 'pending'
  if (row.stale) {
    await pool.query('UPDATE auth.sessions SET last_seen_at = now() WHERE key_hash = $1', [hash])
    setSessionCookie(c, key)   // kto używa aplikacji, nie wylogowuje się sam z siebie
  }
  return {
    id: row.id,
    name: row.name,
    isAdmin: row.is_admin,
    leader: row.leader_id ? { id: row.leader_id, name: row.leader_name } : null,
  }
}

export async function currentUser(c: Context): Promise<SessionUser | null> {
  const state = await sessionState(c)
  return state === 'pending' ? null : state
}

export async function requireUser(c: Context): Promise<SessionUser> {
  const user = await currentUser(c)
  if (!user) throw new Refusal(401, 'Zaloguj się ponownie.')
  return user
}

export async function requireAdmin(c: Context): Promise<SessionUser> {
  const user = await requireUser(c)
  if (!user.isAdmin) throw new Refusal(403, 'Użytkownikami zarządza tylko administrator.')
  return user
}
