import { serveStatic } from '@hono/node-server/serve-static'
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { secureHeaders } from 'hono/secure-headers'
import { z } from 'zod'
import { botName } from './bot.ts'
import { calendarInput, isFromCalendar, receiveCalendar } from './calendar.ts'
import { registerClient } from './clients.ts'
import { config, isSecure } from './config.ts'
import { hashOf, isDuplicate, pool, transaction, type Db } from './db.ts'
import { backupStatus, connectUrl, finishConnect } from './drive.ts'
import { Refusal } from './errors.ts'
import { consumeInvite, createInvite, invitedUser } from './invites.ts'
import { serveMcp, tools } from './mcp.ts'
import { answerRequest, endAllConnections, endConnection, exchange, listConnections, mcpUrl, readLog, readRequest, resourceMetadata, revoke, serverMetadata } from './oauth.ts'
import { loginOptions, registrationOptions, savePasskey, verifyLogin, verifyRegistration, verifyRequest } from './passkeys.ts'
import { announceRequest, createRequest, decide, personName, refuseWhenFull } from './requests.ts'
import { proxyRest } from './rest.ts'
import { deviceOf, endSession, requireAdmin, requireUser, sessionState, startSession } from './sessions.ts'
import { handleUpdate, isFromTelegram, openRequest, pickUpAnswer } from './telegram.ts'
import { claimAccount, createUser, listUsers, loginMethods, setBlocked, updateUser } from './users.ts'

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
  // Asystent w przeglądarce otwiera ekran zgody w nowym oknie i musi zachować z nim kontakt.
  crossOriginOpenerPolicy: 'unsafe-none',
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'https:'],     // zdjęcia autorów z SongTreasures
    frameAncestors: ["'none'"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
  },
}))
app.use(bodyLimit({ maxSize: 1024 * 1024 }))

// Adresy dla programów z obsługą MCP. Nie patrzą na ciasteczko, tylko na klucz w zapytaniu,
// więc wolno je wołać z dowolnej strony.
const forPrograms = ['/mcp', '/oauth/token', '/oauth/register', '/oauth/revoke']
const anywhere = cors({ origin: '*', allowMethods: ['GET', 'POST', 'DELETE'], exposeHeaders: ['WWW-Authenticate'] })
for (const path of [...forPrograms, '/.well-known/*']) app.use(path, anywhere)

// Zapis tylko z naszej własnej strony. Ciasteczko SameSite=Lax już to załatwia;
// to drugi zamek na te same drzwi. Telegram i kalendarz dzwonią z zewnątrz i mają własne klucze.
const FROM_OUTSIDE = ['/api/telegram', '/api/calendar', ...forPrograms]
app.use(async (c, next) => {
  const safe = ['GET', 'HEAD'].includes(c.req.method) || FROM_OUTSIDE.includes(c.req.path)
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
  const state = await sessionState(c)
  return c.json(state === 'pending' ? { user: null, pending: true } : { user: state, pending: false })
})

app.get('/api/login', c => c.json({ telegram: botName() !== null }))

app.post('/api/logout', async c => {
  await endSession(c)
  return c.json({})
})

app.post('/api/login/passkey/options', async c => c.json(await loginOptions()))

app.post('/api/login/passkey', async c => {
  const { response } = await input(c, z.object({ response: z.object({ id: z.string(), response: z.object({ clientDataJSON: z.string() }).passthrough() }).passthrough() }))
  await startSession(c, await verifyLogin(response as unknown as AuthenticationResponseJSON))
  return c.json({})
})

app.post('/api/login/telegram', async c => c.json(await openRequest()))

// ── Prośba o dostęp ──────────────────────────────────────────────
// Te same sposoby co przy logowaniu, tylko z imieniem. Kto ma już konto, po prostu się loguje.

const withName = z.object({ name: personName })

/** Zakłada oczekujące konto razem z sesją, więc po akceptacji urządzenie wchodzi samo. */
async function enterRequest(c: Context, request: Parameters<typeof createRequest>[1], also?: (tx: Db, id: string) => Promise<void>) {
  const id = await transaction(async tx => {
    const created = await createRequest(tx, request)
    await also?.(tx, created)
    await startSession(c, created, tx)
    return created
  })
  announceRequest(id, deviceOf(c)).catch(err => console.error('[prośba]', (err as Error).message))
}

async function requestedName(c: Context) {
  const parsed = withName.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) throw new Refusal(400, 'Wpisz imię i nazwisko, same litery.')
  await refuseWhenFull()
  return parsed.data.name
}

app.post('/api/request/telegram', async c => c.json(await openRequest({ name: await requestedName(c) })))

app.post('/api/request/passkey/options', async c =>
  c.json(await registrationOptions({ id: crypto.randomUUID(), name: await requestedName(c) }, true)))

app.post('/api/request/passkey', async c => {
  const { response } = await input(c, z.object({ response: z.object({ id: z.string(), response: z.object({ clientDataJSON: z.string() }).passthrough() }).passthrough() }))
  const { id, name, credential } = await verifyRequest(response as unknown as RegistrationResponseJSON)
  await enterRequest(c, { id, name }, tx => savePasskey(tx, id, credential, deviceOf(c)))
  return c.json({})
})

// Jedno miejsce na odebranie odpowiedzi z Telegrama: i dla logowania, i dla podpięcia konta.
app.post('/api/telegram/answer', async c => {
  const { id, key } = await input(c, z.object({ id: z.string(), key: z.string() }))
  const answer = await pickUpAnswer(id, key)
  if (answer.state !== 'confirmed') return c.json({ state: answer.state })

  if (!answer.userId) {
    const { rows } = await pool.query('SELECT id FROM auth.users WHERE telegram_id = $1', [answer.telegramId])
    if (rows[0]) await startSession(c, rows[0].id)
    else if (await transaction(async tx => {
      const id = await claimAccount(tx, answer)
      if (id) await startSession(c, id, tx)
      return id
    })) return c.json({ state: 'confirmed' })
    else if (answer.name) await enterRequest(c, { name: answer.name, telegramId: answer.telegramId, telegramName: answer.telegramName })
    else return c.json({ state: 'unknown' })
    return c.json({ state: 'confirmed' })
  }

  const { userId, inviteHash } = answer
  try {
    await transaction(async tx => {
      if (inviteHash) await consumeInvite(tx, inviteHash, userId)
      await tx.query('UPDATE auth.users SET telegram_id = $2, telegram_name = $3, telegram_username = NULL WHERE id = $1', [userId, answer.telegramId, answer.telegramName])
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
  const { telegram, passkeys } = await loginMethods(userId)
  if ((telegram ? 1 : 0) + passkeys.length < 2) throw new Refusal(409, 'To Twój jedyny sposób logowania. Najpierw dodaj drugi.')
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

// ── MCP: logowanie programów ─────────────────────────────────────

// Starsze programy szukają opisu także bez ścieżki albo ze ścieżką w innym miejscu.
for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
  app.get(path, c => c.json(resourceMetadata))
}
for (const path of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/mcp']) {
  app.get(path, c => c.json(serverMetadata))
}

// Resztę załatwia ekran zgody: sprawdza prośbę dopiero po zalogowaniu, więc obcy nie każe
// serwerowi pobierać czegokolwiek z internetu.
app.get('/oauth/authorize', c => c.redirect(`${config.publicUrl}/#/connect${new URL(c.req.url).search}`))

app.post('/oauth/register', async c => {
  c.header('Cache-Control', 'no-store')
  try {
    const client = registerClient(await c.req.json().catch(() => null))
    return c.json({
      client_id: client.id, client_name: client.name, redirect_uris: client.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
    }, 201)
  } catch (err) {
    if (!(err instanceof Refusal)) throw err
    return c.json({ error: 'invalid_client_metadata', error_description: 'redirect_uris must use https, a loopback address or a private scheme.' }, 400)
  }
})

app.post('/oauth/token', async c => {
  c.header('Cache-Control', 'no-store')
  const answer = await exchange(new URLSearchParams(await c.req.text()))
  return c.json(answer, 'error' in answer ? 400 : 200)
})

app.post('/oauth/revoke', async c => {
  await revoke(new URLSearchParams(await c.req.text()).get('token') ?? '')
  return c.json({})
})

app.all('/mcp', serveMcp)

// ── MCP: zgoda, dostępy i dziennik ───────────────────────────────

const withQuery = z.object({ query: z.string().max(8000) })

app.post('/api/connect/check', async c => {
  await requireUser(c)
  const { client, host } = await readRequest((await input(c, withQuery)).query)
  return c.json({ name: client.name, host })
})

app.post('/api/connect', async c => {
  const user = await requireUser(c)
  const { query, allow } = await input(c, withQuery.extend({ allow: z.boolean() }))
  return c.json({ url: await answerRequest(user, query, allow) })
})

const everyone = z.stringbool().optional()

app.get('/api/connections', async c => {
  const user = await requireUser(c)
  return c.json({ address: mcpUrl, connections: await listConnections(user, everyone.parse(c.req.query('everyone')) ?? false) })
})

app.get('/api/connections/log', async c => {
  const user = await requireUser(c)
  const asked = z.object({ connection: z.uuid().optional(), before: z.coerce.number().int().positive().optional(), everyone }).parse(c.req.query())
  const { entries, more } = await readLog(user, asked)
  return c.json({ entries: entries.map(e => ({ ...e, title: tools[e.tool]?.title ?? e.tool, writes: tools[e.tool]?.writes ?? false })), more })
})

app.delete('/api/connections', async c => {
  await endAllConnections(pool, (await requireUser(c)).id, 'user')
  return c.json({})
})

app.delete('/api/connections/:id', async c => {
  await endConnection(await requireUser(c), z.uuid().parse(c.req.param('id')))
  return c.json({})
})

// ── Użytkownicy (tylko administrator) ────────────────────────────

const userInput = z.object({
  name: z.string().trim().min(1).max(80),
  telegramUsername: z.string().max(100).nullish(),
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
  const user = await input(c, userInput)
  const id = await createUser(user)
  // Kto wejdzie przez Telegram, nie potrzebuje linku, a niewysłany link tylko czekałby na znalezienie.
  return c.json({ id, inviteUrl: user.telegramUsername?.trim() ? null : await createInvite(id) })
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
  await endAllConnections(pool, userId(c), 'admin')
  return c.json({})
})

app.post('/api/users/:id/decide', async c => {
  await requireAdmin(c)
  const { approve } = await input(c, z.object({ approve: z.boolean() }))
  if (!await decide(userId(c), approve)) throw new Refusal(409, 'Ta prośba jest już załatwiona.')
  return c.json({})
})

app.delete('/api/users/:id', async c => {
  await pool.query('DELETE FROM auth.users WHERE id = $1', [await requireOther(c)])
  return c.json({})
})

// ── Kopie zapasowe (tylko administrator) ─────────────────────────

app.get('/api/backups', async c => {
  await requireAdmin(c)
  return c.json(await backupStatus())
})

app.post('/api/drive/connect', async c => c.json({ url: await connectUrl((await requireAdmin(c)).id) }))

// Google odsyła tu przeglądarkę, czasem inną niż zainstalowana aplikacja, więc zamiast
// przekierowania pokazujemy samodzielną stronę z wynikiem.
app.get('/api/drive/callback', async c => {
  let message = 'Dysk Google połączony. Pierwsza kopia pojawi się po najbliższej nocy.'
  try {
    if (c.req.query('error')) throw new Refusal(400, 'Nie udzielono zgody w Google. Możesz spróbować ponownie w Ustawieniach.')
    await finishConnect(c.req.query('state') ?? '', c.req.query('code') ?? '')
  } catch (err) {
    if (!(err instanceof Refusal)) console.error('[dysk]', (err as Error).message)
    message = err instanceof Refusal ? err.message : 'Nie udało się połączyć Dysku Google. Spróbuj ponownie w Ustawieniach.'
  }
  return c.html(`<!DOCTYPE html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Song Steward</title>
<body style="font:17px/1.5 system-ui;max-width:340px;margin:18vh auto;padding:0 24px;text-align:center"><p>${message}</p><p><a href="/#/settings">Wróć do Song Steward</a></p></body></html>`)
})

// ── Kalendarz zboru ──────────────────────────────────────────────

app.post('/api/calendar', async c => {
  if (!isFromCalendar(c.req.header('authorization'))) throw new Refusal(401, 'Nieprawidłowy klucz kalendarza.')
  return c.json(await receiveCalendar(await input(c, calendarInput)))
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
  // index.html, sw.js i version.json muszą być zawsze świeże, inaczej telefon zostaje na starej wersji.
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-cache')
})
app.use('*', serveStatic({ root: './dist' }))
