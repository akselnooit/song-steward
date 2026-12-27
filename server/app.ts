import { serveStatic } from '@hono/node-server/serve-static'
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { secureHeaders } from 'hono/secure-headers'
import { z } from 'zod'
import { config, emailReady, isSecure } from './config.ts'
import { hashOf, isDuplicate, pool, transaction } from './db.ts'
import { sendCode, verifyCode } from './email.ts'
import { Refusal } from './errors.ts'
import { consumeInvite, createInvite, invitedUser } from './invites.ts'
import { loginOptions, registrationOptions, savePasskey, verifyLogin, verifyRegistration } from './passkeys.ts'
import { proxyRest } from './rest.ts'
import { currentUser, deviceOf, endSession, requireAdmin, requireUser, startSession } from './sessions.ts'
import { botConnected, handleUpdate, isFromTelegram, openRequest, pickUpAnswer } from './telegram.ts'
import { createUser, listUsers, loginMethods, setBlocked, updateUser } from './users.ts'

export const app = new Hono()

app.onError((err, c) => {
  if (err instanceof Refusal) return c.json({ error: err.message }, err.status)
  if (err instanceof z.ZodError) return c.json({ error: 'Nieprawidłowe dane.' }, 400)
  console.error('[server]', c.req.method, c.req.path, err.message)
  return c.json({ error: 'Coś poszło nie tak. Spróbuj ponownie.' }, 500)
})

app.use(secureHeaders({
  strictTransportSecurity: isSecure ? 'max-age=31536000' : false,
  referrerPolicy: 'no-referrer',
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    fontSrc: ["'self'", 'https://fonts.gstatic.com'],
    imgSrc: ["'self'", 'data:', 'https:'],     // zdjęcia autorów z SongTreasures
    frameAncestors: ["'none'"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
  },
}))
app.use(bodyLimit({ maxSize: 1024 * 1024 }))

// Zapis tylko z naszej własnej strony. Ciasteczko SameSite=Lax już to załatwia;
// to drugi zamek na te same drzwi. Telegram dzwoni z zewnątrz i ma własny sekret.
app.use(async (c, next) => {
  const safe = ['GET', 'HEAD'].includes(c.req.method) || c.req.path === '/api/telegram'
  if (!safe && c.req.header('origin') !== config.publicUrl) throw new Refusal(403, 'Niedozwolone źródło żądania.')
  await next()
})

async function input<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> {
  return schema.parse(await c.req.json().catch(() => ({})))
}

app.get('/api/health', async c => {
  const database = await pool.query('SELECT 1').then(() => true, () => false)
  return c.json({ database, version: config.version }, database ? 200 : 503)
})

// ── Logowanie ────────────────────────────────────────────────────

app.get('/api/me', async c => {
  c.header('Cache-Control', 'no-store')
  return c.json({ user: await currentUser(c) })
})

app.get('/api/login', c => c.json({ telegram: botConnected(), email: emailReady }))

app.post('/api/logout', async c => {
  await endSession(c)
  return c.json({})
})

app.post('/api/login/email', async c => {
  const { email } = await input(c, z.object({ email: z.string().trim().email().max(200) }))
  return c.json(await sendCode(email))
})

app.post('/api/login/email/verify', async c => {
  const { id, key, code } = await input(c, z.object({ id: z.string(), key: z.string(), code: z.string().max(12) }))
  await startSession(c, await verifyCode(id, key, code))
  return c.json({ user: true })
})

app.post('/api/login/passkey/options', async c => c.json(await loginOptions()))

app.post('/api/login/passkey', async c => {
  const { response } = await input(c, z.object({ response: z.object({ id: z.string(), response: z.object({ clientDataJSON: z.string() }).passthrough() }).passthrough() }))
  await startSession(c, await verifyLogin(response as unknown as AuthenticationResponseJSON))
  return c.json({ user: true })
})

app.post('/api/login/telegram', async c => c.json(await openRequest()))

// Jedno miejsce na odebranie odpowiedzi z Telegrama: i dla logowania, i dla podpięcia konta.
app.post('/api/telegram/answer', async c => {
  const { id, key } = await input(c, z.object({ id: z.string(), key: z.string() }))
  const answer = await pickUpAnswer(id, key)
  if (answer.state !== 'confirmed') return c.json({ state: answer.state })

  if (!answer.userId) {
    const { rows } = await pool.query('SELECT id FROM auth.users WHERE telegram_id = $1', [answer.telegramId])
    if (!rows[0]) return c.json({ state: 'unknown' })
    await startSession(c, rows[0].id)
    return c.json({ state: 'confirmed' })
  }

  const { userId, inviteHash } = answer
  try {
    await transaction(async tx => {
      if (inviteHash) await consumeInvite(tx, inviteHash, userId)
      await tx.query('UPDATE auth.users SET telegram_id = $2, telegram_name = $3 WHERE id = $1', [userId, answer.telegramId, answer.telegramName])
      if (inviteHash) await startSession(c, userId, tx)
    })
  } catch (err) {
    if (isDuplicate(err)) return c.json({ state: 'taken' })
    throw err
  }
  return c.json({ state: 'confirmed' })
})

app.post('/api/telegram', async c => {
  if (!config.telegramToken || !isFromTelegram(c.req.header('x-telegram-bot-api-secret-token'))) return c.json({}, 404)
  try {
    await handleUpdate(await c.req.json())
  } catch (err) {
    // Błąd kazałby Telegramowi wysyłać tę samą wiadomość w kółko.
    console.error('[telegram]', (err as Error).message)
  }
  return c.json({})
})

// ── Zaproszenie i własne konto ───────────────────────────────────
// Z kluczem zaproszenia działa niezalogowany zaproszony, bez niego zalogowany właściciel konta.

const withInvite = z.object({ invite: z.string().max(100).optional() })

async function owner(c: Context, invite?: string) {
  return invite ? invitedUser(invite) : requireUser(c)
}

app.post('/api/invite', async c => {
  const { invite } = await input(c, z.object({ invite: z.string().max(100) }))
  return c.json({ name: (await invitedUser(invite)).name })
})

app.post('/api/account/passkey/options', async c => {
  const { invite } = await input(c, withInvite)
  return c.json(await registrationOptions(await owner(c, invite)))
})

app.post('/api/account/passkey', async c => {
  const { invite, response } = await input(c, withInvite.extend({
    response: z.object({ id: z.string(), response: z.object({ clientDataJSON: z.string() }).passthrough() }).passthrough(),
  }))
  const user = await owner(c, invite)
  const credential = await verifyRegistration(user.id, response as unknown as RegistrationResponseJSON)
  await transaction(async tx => {
    if (invite) await consumeInvite(tx, hashOf(invite), user.id)
    await savePasskey(tx, user.id, credential, deviceOf(c))
    if (invite) await startSession(c, user.id, tx)
  })
  return c.json({})
})

app.post('/api/account/telegram', async c => {
  const { invite } = await input(c, withInvite)
  const user = await owner(c, invite)
  return c.json(await openRequest({ userId: user.id, inviteHash: invite ? hashOf(invite) : undefined }))
})

app.get('/api/account', async c => c.json(await loginMethods((await requireUser(c)).id)))

/** Nikt nie odcina się sam: ostatniej metody logowania nie da się usunąć. */
async function refuseLastMethod(userId: string) {
  const { email, telegram, passkeys } = await loginMethods(userId)
  const count = (email && emailReady ? 1 : 0) + (telegram ? 1 : 0) + passkeys.length
  if (count < 2) throw new Refusal(409, 'To Twój jedyny sposób logowania. Najpierw dodaj drugi.')
}

app.delete('/api/account/passkey/:id', async c => {
  const user = await requireUser(c)
  await refuseLastMethod(user.id)
  await pool.query('DELETE FROM auth.passkeys WHERE id = $1 AND user_id = $2', [c.req.param('id'), user.id])
  return c.json({})
})

app.delete('/api/account/telegram', async c => {
  const user = await requireUser(c)
  await refuseLastMethod(user.id)
  await pool.query('UPDATE auth.users SET telegram_id = NULL, telegram_name = NULL WHERE id = $1', [user.id])
  return c.json({})
})

// ── Użytkownicy (tylko administrator) ────────────────────────────

const userInput = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email().max(200).nullable(),
  leaderId: z.string().uuid().nullable(),
})
const userId = (c: Context) => z.string().uuid().parse(c.req.param('id'))

async function requireOther(c: Context): Promise<string> {
  const admin = await requireAdmin(c)
  const id = userId(c)
  if (id === admin.id) throw new Refusal(409, 'Nie możesz zablokować ani usunąć własnego konta.')
  return id
}

app.get('/api/users', async c => {
  await requireAdmin(c)
  return c.json(await listUsers())
})

app.post('/api/users', async c => {
  await requireAdmin(c)
  const id = await createUser(await input(c, userInput))
  return c.json({ id, inviteUrl: await createInvite(id) })
})

app.put('/api/users/:id', async c => {
  await requireAdmin(c)
  await updateUser(userId(c), await input(c, userInput))
  return c.json({})
})

app.post('/api/users/:id/invite', async c => {
  await requireAdmin(c)
  const id = userId(c)
  const { rows } = await pool.query('SELECT blocked_at FROM auth.users WHERE id = $1', [id])
  if (!rows[0]) throw new Refusal(404, 'Nie ma takiego użytkownika.')
  if (rows[0].blocked_at) throw new Refusal(409, 'Najpierw odblokuj to konto.')
  return c.json({ inviteUrl: await createInvite(id) })
})

app.post('/api/users/:id/block', async c => {
  const { blocked } = await input(c, z.object({ blocked: z.boolean() }))
  await setBlocked(await requireOther(c), blocked)
  return c.json({})
})

app.post('/api/users/:id/logout', async c => {
  await requireAdmin(c)
  await pool.query('DELETE FROM auth.sessions WHERE user_id = $1', [userId(c)])
  return c.json({})
})

app.delete('/api/users/:id', async c => {
  await pool.query('DELETE FROM auth.users WHERE id = $1', [await requireOther(c)])
  return c.json({})
})

app.all('/api/*', c => c.json({ error: 'Nie ma takiego adresu.' }, 404))

// ── Dane i pliki strony ──────────────────────────────────────────

app.all('/rest/v1/*', proxyRest)

app.use('/assets/*', async (c, next) => {
  await next()
  if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable')
})
app.use('*', async (c, next) => {
  await next()
  // index.html i version.json muszą być zawsze świeże, inaczej telefon zostaje na starej wersji.
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-cache')
})
app.use('*', serveStatic({ root: './dist' }))
