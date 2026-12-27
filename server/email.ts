import crypto from 'node:crypto'
import nodemailer from 'nodemailer'
import { config, emailReady } from './config.ts'
import { hashOf, newKey, pool } from './db.ts'
import { Refusal } from './errors.ts'

const MAX_ATTEMPTS = 5

const transport = emailReady ? nodemailer.createTransport({
  host: config.smtp.host,
  port: config.smtp.port,
  secure: config.smtp.port === 465,
  requireTLS: config.smtp.port !== 465,
  auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.password } : undefined,
}) : null

const codeHash = (id: string, code: string) => hashOf(`${id}:${code}`)

/** Zawsze odpowiada tak samo, żeby nie dało się sprawdzać, kto ma konto. */
export async function sendCode(address: string, name: string | null = null): Promise<{ id: string; key: string }> {
  if (!transport) throw new Refusal(409, 'Logowanie przez e-mail jest wyłączone.')
  const email = address.toLowerCase()
  const { rows } = await pool.query('SELECT id FROM auth.users WHERE email = $1 AND blocked_at IS NULL', [email])
  const userId: string | null = rows[0]?.id ?? null
  const recent = await pool.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE email = $1)::int AS own
       FROM auth.email_codes WHERE created_at > now() - interval '1 hour'`, [email])
  if (recent.rows[0].total >= 40) throw new Refusal(429, 'Za dużo prób naraz. Spróbuj za godzinę.')

  const request = { id: newKey(18), key: newKey() }
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  // Limit dla jednej osoby jest cichy: komunikat zdradziłby, że konto istnieje.
  const send = recent.rows[0].own < 5 && (userId !== null || name !== null)
  await pool.query('INSERT INTO auth.email_codes (id, key_hash, user_id, code_hash, name, email) VALUES ($1, $2, $3, $4, $5, $6)',
    [request.id, hashOf(request.key), send ? userId : null, codeHash(request.id, code), send ? name : null, email])
  if (send) {
    // Bez `await`: czas odpowiedzi też nie może zdradzać, czy mail wyszedł.
    transport.sendMail({
      from: { name: 'Song Steward', address: config.smtp.from },
      to: email,
      subject: `${code} to Twój kod do Song Steward`,
      text: `Twój kod logowania do Song Steward: ${code}\n\nKod działa przez 10 minut. Jeśli to nie Ty, zignoruj tę wiadomość.`,
    }).catch(err => console.error('[email] nie wysłano kodu:', (err as { code?: string }).code ?? 'nieznany błąd'))
  }
  return request
}

/** Właściciel adresu potwierdzony kodem: istniejące konto albo dane do prośby o nowe. */
export async function verifyCode(id: string, key: string, code: string): Promise<{ userId: string | null; name: string | null; email: string }> {
  // Próba jest liczona, zanim kod zostanie porównany, więc równoległe zgadywanie nic nie daje.
  const { rows } = await pool.query(
    `UPDATE auth.email_codes SET attempts = attempts + 1
      WHERE id = $1 AND key_hash = $2 AND NOT used AND attempts < $3 AND created_at > now() - interval '10 minutes'
      RETURNING user_id, code_hash, name, email`,
    [id, hashOf(key), MAX_ATTEMPTS],
  )
  if (!rows[0]) throw new Refusal(400, 'Kod wygasł. Wyślij nowy.')
  if ((!rows[0].user_id && !rows[0].name) || rows[0].code_hash !== codeHash(id, code)) {
    throw new Refusal(400, 'Nieprawidłowy kod. Sprawdź e-mail i spróbuj ponownie.')
  }
  const used = await pool.query('UPDATE auth.email_codes SET used = true WHERE id = $1 AND NOT used', [id])
  if (!used.rowCount) throw new Refusal(400, 'Kod wygasł. Wyślij nowy.')
  return { userId: rows[0].user_id, name: rows[0].name, email: rows[0].email }
}

export function sendWelcome(email: string): void {
  transport?.sendMail({
    from: { name: 'Song Steward', address: config.smtp.from },
    to: email,
    subject: 'Masz już dostęp do Song Steward',
    text: `Administrator zaakceptował Twoją prośbę. Zaloguj się: ${config.publicUrl}`,
  }).catch(err => console.error('[email] nie wysłano powitania:', (err as { code?: string }).code ?? 'nieznany błąd'))
}
