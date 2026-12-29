import crypto from 'node:crypto'
import { OAuthError, OAuthErrorCode, type AuthInfo } from '@modelcontextprotocol/server'
import { findClient, hostOf, sameAddress } from './clients.ts'
import { config } from './config.ts'
import { hashOf, newKey, pool, transaction, type Db } from './db.ts'
import { Refusal } from './errors.ts'
import type { SessionUser } from './sessions.ts'

// Logowanie programów z obsługą MCP kontem użytkownika: OAuth 2.1 z PKCE, tak jak opisuje
// to standard MCP 2026-07-28. Program odsyła człowieka do nas, człowiek loguje się jak zwykle
// (Face ID albo Telegram) i zgadza się, a program dostaje własne klucze. Hasła ani sesji nie widzi.

export const mcpUrl = `${config.publicUrl}/mcp`
export const SCOPE = 'songs'

export const resourceMetadata = {
  resource: mcpUrl,
  resource_name: 'Song Steward',
  authorization_servers: [config.publicUrl],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ['header'],
}

export const serverMetadata = {
  issuer: config.publicUrl,
  authorization_endpoint: `${config.publicUrl}/oauth/authorize`,
  token_endpoint: `${config.publicUrl}/oauth/token`,
  registration_endpoint: `${config.publicUrl}/oauth/register`,
  revocation_endpoint: `${config.publicUrl}/oauth/revoke`,
  scopes_supported: [SCOPE, 'offline_access'],
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'],
  revocation_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
}

/** Klucze otwierają tylko ten serwer, więc prośba o dostęp do innego nie ma sensu. Starsze programy nie podają nic. */
const isOurs = (resource: string | null) =>
  resource === null || [mcpUrl, config.publicUrl].includes(resource.replace(/\/$/, ''))

// ── Zgoda ────────────────────────────────────────────────────────

/** Sprawdza prośbę programu. Przy błędzie nie odsyłamy przeglądarki, bo adresowi jeszcze nie można ufać. */
export async function readRequest(query: string) {
  const asked = new URLSearchParams(query)
  const client = await findClient(asked.get('client_id') ?? '')
  const redirectUri = asked.get('redirect_uri') ?? ''
  if (!client.redirectUris.some(uri => sameAddress(uri, redirectUri))) {
    throw new Refusal(400, `${client.name}: adres powrotu nie zgadza się z tym, który podał ten program.`)
  }
  const challenge = asked.get('code_challenge') ?? ''
  if (asked.get('response_type') !== 'code' || asked.get('code_challenge_method') !== 'S256'
    || !/^[\w-]{43}$/.test(challenge) || !isOurs(asked.get('resource'))) {
    throw new Refusal(400, `${client.name}: ten program wysłał nieprawidłową prośbę o połączenie.`)
  }
  return { client, redirectUri, challenge, state: asked.get('state'), host: hostOf(redirectUri) }
}

/** Zapisuje decyzję i zwraca adres, na który ma wrócić przeglądarka. */
export async function answerRequest(user: SessionUser, query: string, allow: boolean): Promise<string> {
  const { client, redirectUri, challenge, state, host } = await readRequest(query)
  const back = new URL(redirectUri)
  if (allow) {
    const code = newKey()
    await pool.query(
      `INSERT INTO auth.connection_codes (code_hash, user_id, client_id, client_name, client_host, redirect_uri, challenge, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() + interval '5 minutes')`,
      [hashOf(code), user.id, client.id, client.name, host, redirectUri, challenge])
    back.searchParams.set('code', code)
  } else {
    back.searchParams.set('error', 'access_denied')
  }
  if (state !== null) back.searchParams.set('state', state)
  back.searchParams.set('iss', config.publicUrl)
  return back.href
}

// ── Klucze ───────────────────────────────────────────────────────

const ACCESS_SECONDS = 60 * 60
const ACTIVE = 'u.blocked_at IS NULL AND u.requested_at IS NULL'

async function issueKeys(db: Db, connectionId: string) {
  const [access, refresh] = [newKey(), newKey()]
  await db.query(
    `INSERT INTO auth.connection_keys (key_hash, connection_id, kind, expires_at)
     VALUES ($1, $3, 'access', now() + $4 * interval '1 second'), ($2, $3, 'refresh', now() + interval '180 days')`,
    [hashOf(access), hashOf(refresh), connectionId, ACCESS_SECONDS])
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: SCOPE }
}

/** Odcina dostępy: klucze znikają od razu, historia zostaje. `which` to warunek na `auth.connections c`. */
async function end(db: Db, by: 'user' | 'admin' | 'program' | 'misuse', which: string, values: unknown[]): Promise<number> {
  const { rows } = await db.query(
    `UPDATE auth.connections c SET ended_at = now(), ended_by = '${by}' WHERE c.ended_at IS NULL AND ${which} RETURNING c.id`, values)
  await db.query('DELETE FROM auth.connection_keys WHERE connection_id = ANY($1)', [rows.map(r => r.id)])
  return rows.length
}

function provesCode(verifier: string, challenge: string): boolean {
  const own = crypto.createHash('sha256').update(verifier).digest('base64url')
  return own.length === challenge.length && crypto.timingSafeEqual(Buffer.from(own), Buffer.from(challenge))
}

// Obie wymiany zwracają `null` zamiast rzucać błąd: odcięcie dostępu musi się zapisać,
// a błąd cofnąłby całą transakcję.

const fromCode = (form: URLSearchParams) => transaction(async tx => {
  const { rows: [code] } = await tx.query(
    `SELECT c.* FROM auth.connection_codes c JOIN auth.users u ON u.id = c.user_id
      WHERE c.code_hash = $1 AND c.expires_at > now() AND ${ACTIVE} FOR UPDATE OF c`, [hashOf(form.get('code') ?? '')])
  if (!code) return null
  if (code.used_at) {
    // Ten sam kod drugi raz: ktoś go podejrzał. Nie wiadomo, kto był pierwszy, więc odcinamy oba.
    await end(tx, 'misuse', 'c.id = $1', [code.connection_id])
    return null
  }
  await tx.query('UPDATE auth.connection_codes SET used_at = now() WHERE code_hash = $1', [code.code_hash])
  if (form.get('client_id') !== code.client_id || (form.get('redirect_uri') ?? code.redirect_uri) !== code.redirect_uri
    || !provesCode(form.get('code_verifier') ?? '', code.challenge)) return null
  const { rows: [connection] } = await tx.query(
    'INSERT INTO auth.connections (user_id, client_id, client_name, client_host) VALUES ($1, $2, $3, $4) RETURNING id',
    [code.user_id, code.client_id, code.client_name, code.client_host])
  await tx.query('UPDATE auth.connection_codes SET connection_id = $2 WHERE code_hash = $1', [code.code_hash, connection.id])
  return issueKeys(tx, connection.id)
})

const fromRefresh = (form: URLSearchParams) => transaction(async tx => {
  const { rows: [key] } = await tx.query(
    `SELECT k.key_hash, k.connection_id, c.client_id, k.used_at < now() - interval '1 minute' AS reused
       FROM auth.connection_keys k JOIN auth.connections c ON c.id = k.connection_id JOIN auth.users u ON u.id = c.user_id
      WHERE k.key_hash = $1 AND k.kind = 'refresh' AND k.expires_at > now() AND c.ended_at IS NULL AND ${ACTIVE} FOR UPDATE OF k`,
    [hashOf(form.get('refresh_token') ?? '')])
  if (!key || key.client_id !== form.get('client_id')) return null
  // Przez minutę wolno ponowić: przy słabym zasięgu nowa para potrafi nie dotrzeć. Później to już cudze użycie.
  if (key.reused) {
    await end(tx, 'misuse', 'c.id = $1', [key.connection_id])
    return null
  }
  await tx.query('UPDATE auth.connection_keys SET used_at = COALESCE(used_at, now()) WHERE key_hash = $1', [key.key_hash])
  return issueKeys(tx, key.connection_id)
})

/** Odpowiedź na `/oauth/token`: klucze albo błąd z nazwą ustaloną w OAuth. */
export async function exchange(form: URLSearchParams): Promise<Awaited<ReturnType<typeof issueKeys>> | { error: string; error_description: string }> {
  const type = form.get('grant_type')
  if (type !== 'authorization_code' && type !== 'refresh_token') {
    return { error: 'unsupported_grant_type', error_description: 'Use authorization_code or refresh_token.' }
  }
  if (!isOurs(form.get('resource'))) return { error: 'invalid_target', error_description: `Tokens are issued only for ${mcpUrl}.` }
  const keys = await (type === 'refresh_token' ? fromRefresh(form) : fromCode(form))
  return keys ?? { error: 'invalid_grant', error_description: 'The grant is invalid, expired or already used. Sign in again.' }
}

export async function revoke(token: string): Promise<void> {
  await transaction(tx => end(tx, 'program', 'c.id = (SELECT connection_id FROM auth.connection_keys WHERE key_hash = $1)', [hashOf(token)]))
}

/** Kto pyta i przez który dostęp. */
export type Member = Pick<SessionUser, 'id' | 'name' | 'leader'> & { connection: { id: string; name: string } }

/** Kto stoi za kluczem. Sprawdzane przy każdym wywołaniu, więc blokada i odłączenie działają od razu. */
export async function verifyAccessToken(token: string): Promise<AuthInfo> {
  const { rows: [row] } = await pool.query(
    `SELECT c.id, c.client_id, extract(epoch FROM k.expires_at)::int AS expires, c.client_name,
            u.id AS user_id, u.name, l.id AS leader_id, l.name AS leader_name
       FROM auth.connection_keys k JOIN auth.connections c ON c.id = k.connection_id JOIN auth.users u ON u.id = c.user_id
       LEFT JOIN public.worship_leaders l ON l.auth_user_id = u.id
      WHERE k.key_hash = $1 AND k.kind = 'access' AND k.expires_at > now() AND c.ended_at IS NULL AND ${ACTIVE}`, [hashOf(token)])
  if (!row) throw new OAuthError(OAuthErrorCode.InvalidToken, 'The access token is invalid or has expired')
  const member: Member = {
    id: row.user_id, name: row.name,
    leader: row.leader_id ? { id: row.leader_id, name: row.leader_name } : null,
    connection: { id: row.id, name: row.client_name },
  }
  return { token, clientId: row.client_id, scopes: [SCOPE], expiresAt: row.expires, resource: new URL(mcpUrl), extra: { member } }
}

// ── Dostępy i dziennik w Ustawieniach ────────────────────────────
// Każdy widzi i odcina swoje. Administrator widzi i odcina wszystkie.

type Viewer = Pick<SessionUser, 'id' | 'isAdmin'>

export async function listConnections(viewer: Viewer, everyone: boolean) {
  const { rows } = await pool.query(
    `SELECT c.id, c.client_name AS name, c.client_host AS host, u.name AS "userName", c.user_id = $1 AS mine,
            c.created_at AS "createdAt", c.last_used_at AS "lastUsedAt", c.ended_at AS "endedAt", c.ended_by AS "endedBy",
            (SELECT count(*)::int FROM auth.connection_log g WHERE g.connection_id = c.id) AS calls
       FROM auth.connections c JOIN auth.users u ON u.id = c.user_id
      WHERE c.user_id = $1 OR $2
      ORDER BY c.ended_at DESC NULLS FIRST, COALESCE(c.last_used_at, c.created_at) DESC`, [viewer.id, everyone && viewer.isAdmin])
  return rows
}

const PAGE = 50

/** Wpisy od najnowszego. `before` to numer ostatniego już pokazanego wpisu. */
export async function readLog(viewer: Viewer, { connection, before, everyone }: { connection?: string; before?: number; everyone?: boolean }) {
  const { rows } = await pool.query(
    `SELECT g.id::int, g.at, g.tool, g.input, g.ok, g.summary, g.connection_id AS "connectionId", c.client_name AS "clientName", u.name AS "userName"
       FROM auth.connection_log g JOIN auth.connections c ON c.id = g.connection_id JOIN auth.users u ON u.id = c.user_id
      WHERE (c.user_id = $1 OR ($2 AND ($3::uuid IS NOT NULL OR $4)))
        AND ($3::uuid IS NULL OR c.id = $3) AND ($5::bigint IS NULL OR g.id < $5)
      ORDER BY g.id DESC LIMIT ${PAGE + 1}`, [viewer.id, viewer.isAdmin, connection ?? null, everyone ?? false, before ?? null])
  return { entries: rows.slice(0, PAGE), more: rows.length > PAGE }
}

export async function endConnection(viewer: Viewer, id: string): Promise<void> {
  await transaction(async tx => {
    if (await end(tx, 'user', 'c.id = $1 AND c.user_id = $2', [id, viewer.id])) return
    if (viewer.isAdmin) await end(tx, 'admin', 'c.id = $1', [id])
  })
}

/** Wszystkie dostępy jednej osoby naraz: na jej prośbę albo razem z blokadą i wylogowaniem przez administratora. */
export const endAllConnections = (db: Db, userId: string, by: 'user' | 'admin') => end(db, by, 'c.user_id = $1', [userId])

/**
 * Wykonuje wywołanie i zapisuje je w dzienniku. Najpierw wpis, potem działanie: gdy wpisu
 * nie da się zapisać, narzędzie w ogóle nie rusza.
 */
export async function logged<T extends { summary: string }>(member: Member, tool: string, input: object, work: () => Promise<T>): Promise<T> {
  const { rows: [entry] } = await pool.query(
    `WITH used AS (UPDATE auth.connections SET last_used_at = now() WHERE id = $1)
     INSERT INTO auth.connection_log (connection_id, tool, input) VALUES ($1, $2, $3) RETURNING id`,
    [member.connection.id, tool, JSON.stringify(input)])
  const finish = async (ok: boolean, summary: string) => {
    await pool.query('UPDATE auth.connection_log SET ok = $2, summary = $3 WHERE id = $1', [entry.id, ok, summary])
    console.log(`[mcp] #${entry.id} ${member.name} · ${member.connection.name} · ${tool} ${JSON.stringify(input)} → ${ok ? 'ok' : 'odmowa'}: ${summary}`.replace(/\s+/g, ' '))
  }
  let result: T
  try {
    result = await work()
  } catch (err) {
    const known = err instanceof Refusal
    if (!known) console.error(`[mcp] #${entry.id} ${tool}:`, (err as Error).message)
    await finish(false, known ? err.message : 'Błąd serwera')
    throw known ? err : new Error('Coś poszło nie tak po stronie Song Steward. Spróbuj ponownie.')
  }
  await finish(true, result.summary)
  return result
}
