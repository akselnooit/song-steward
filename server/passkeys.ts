import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import { config } from './config.ts'
import { pool, type Db } from './db.ts'
import { Refusal } from './errors.ts'

const rpID = new URL(config.publicUrl).hostname
const FAILED = 'Nie udało się potwierdzić klucza. Spróbuj ponownie.'

/** Wyzwanie jest jednorazowe: odczytanie je usuwa. */
async function takeChallenge(clientData: string, userId: string | null, request = false) {
  let challenge = ''
  try {
    challenge = String(JSON.parse(Buffer.from(clientData, 'base64url').toString('utf8')).challenge)
  } catch { /* śmieci od klienta kończą się odmową niżej */ }
  const { rows } = await pool.query(
    `DELETE FROM auth.challenges
      WHERE challenge = $1 AND user_id IS NOT DISTINCT FROM $2 AND (name IS NOT NULL) = $3 AND created_at > now() - interval '10 minutes'
      RETURNING challenge, name, new_user_id`,
    [challenge, userId, request],
  )
  if (!rows[0]) throw new Refusal(400, FAILED)
  return rows[0] as { challenge: string; name: string | null; new_user_id: string | null }
}

const remember = (challenge: string, userId: string | null) =>
  pool.query('INSERT INTO auth.challenges (challenge, user_id) VALUES ($1, $2)', [challenge, userId])

/** `request` = klucz do konta, które dopiero powstanie i będzie czekać na akceptację. */
export async function registrationOptions(user: { id: string; name: string }, request = false) {
  const { rows } = await pool.query('SELECT id, transports FROM auth.passkeys WHERE user_id = $1', [user.id])
  const options = await generateRegistrationOptions({
    rpName: 'Song Steward',
    rpID,
    userName: user.name,
    userDisplayName: user.name,
    userID: new Uint8Array(Buffer.from(user.id)),
    excludeCredentials: rows,
    // Klucz zapisany w urządzeniu: logowanie nie wymaga wpisywania nazwy użytkownika.
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  })
  if (request) {
    await pool.query('INSERT INTO auth.challenges (challenge, name, new_user_id) VALUES ($1, $2, $3)', [options.challenge, user.name, user.id])
  } else await remember(options.challenge, user.id)
  return options
}

async function verifiedCredential(response: RegistrationResponseJSON, expectedChallenge: string) {
  const result = await verifyRegistrationResponse({
    response, expectedChallenge, expectedOrigin: config.publicUrl, expectedRPID: rpID, requireUserVerification: true,
  }).catch(() => null)
  if (!result?.verified) throw new Refusal(400, FAILED)
  return result.registrationInfo.credential
}

export async function verifyRegistration(userId: string, response: RegistrationResponseJSON) {
  return verifiedCredential(response, (await takeChallenge(response.response.clientDataJSON, userId)).challenge)
}

export async function verifyRequest(response: RegistrationResponseJSON) {
  const { challenge, name, new_user_id } = await takeChallenge(response.response.clientDataJSON, null, true)
  return { id: new_user_id!, name: name!, credential: await verifiedCredential(response, challenge) }
}

export async function savePasskey(
  db: Db, userId: string, credential: Awaited<ReturnType<typeof verifyRegistration>>, device: string,
) {
  await db.query(
    `INSERT INTO auth.passkeys (id, user_id, public_key, counter, transports, device) VALUES ($1, $2, $3, $4, $5, $6)`,
    [credential.id, userId, Buffer.from(credential.publicKey), credential.counter, credential.transports ?? [], device],
  )
}

export async function loginOptions() {
  const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' })
  await remember(options.challenge, null)
  return options
}

/** Zwraca id użytkownika, do którego należy klucz. */
export async function verifyLogin(response: AuthenticationResponseJSON): Promise<string> {
  const { challenge: expectedChallenge } = await takeChallenge(response.response.clientDataJSON, null)
  const { rows } = await pool.query('SELECT * FROM auth.passkeys WHERE id = $1', [response.id])
  const passkey = rows[0]
  if (!passkey) throw new Refusal(400, 'Ten klucz nie jest już połączony z żadnym kontem.')
  const result = await verifyAuthenticationResponse({
    response, expectedChallenge, expectedOrigin: config.publicUrl, expectedRPID: rpID, requireUserVerification: true,
    credential: {
      id: passkey.id,
      publicKey: new Uint8Array(passkey.public_key),
      counter: Number(passkey.counter),
      transports: passkey.transports,
    },
  }).catch(() => null)
  if (!result?.verified) throw new Refusal(400, FAILED)
  await pool.query('UPDATE auth.passkeys SET counter = $2, last_used_at = now() WHERE id = $1',
    [passkey.id, result.authenticationInfo.newCounter])
  return passkey.user_id
}
