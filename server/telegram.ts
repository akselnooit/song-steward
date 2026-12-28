import crypto from 'node:crypto'
import { botName, call, webhookSecret } from './bot.ts'
import { config } from './config.ts'
import { hashOf, newKey, pool } from './db.ts'
import { Refusal } from './errors.ts'
import { decide, isAdminTelegram } from './requests.ts'

// Bot pyta właściciela konta Telegram, czy urządzenie może się zalogować albo czy podpiąć
// to konto do użytkownika Song Steward. Administratora pyta o nowe konta.

const VALID = `created_at > now() - interval '10 minutes'`

export function isFromTelegram(given: string | undefined): boolean {
  const a = Buffer.from(given ?? '')
  const b = Buffer.from(webhookSecret())
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

export interface TelegramRequest { id: string; key: string; code: string; url: string }

export async function openRequest(link: { userId?: string; inviteHash?: string; name?: string } = {}): Promise<TelegramRequest> {
  if (!botName()) throw new Refusal(409, 'Logowanie przez Telegram jest chwilowo niedostępne.')
  const { rows } = await pool.query(`SELECT count(*)::int AS open FROM auth.telegram_requests WHERE ${VALID}`)
  if (rows[0].open > 200) throw new Refusal(429, 'Za dużo prób naraz. Spróbuj za kilka minut.')
  const request = { id: newKey(18), key: newKey(), code: String(crypto.randomInt(1000, 10000)) }
  await pool.query(
    'INSERT INTO auth.telegram_requests (id, key_hash, user_id, invite_hash, code, name) VALUES ($1, $2, $3, $4, $5, $6)',
    [request.id, hashOf(request.key), link.userId ?? null, link.inviteHash ?? null, request.code, link.name ?? null],
  )
  return { ...request, url: `https://t.me/${botName()}?start=${request.id}` }
}

export type Answer =
  | { state: 'waiting' | 'refused' | 'expired' }
  | { state: 'confirmed'; telegramId: string; telegramName: string | null; telegramUsername: string | null; userId: string | null; inviteHash: string | null; name: string | null }

/** Co się stało z prośbą tego urządzenia. Odpowiedź można odebrać tylko raz. */
export async function pickUpAnswer(id: string, key: string): Promise<Answer> {
  const { rows } = await pool.query(
    `SELECT answer FROM auth.telegram_requests WHERE id = $1 AND key_hash = $2 AND ${VALID}`, [id, hashOf(key)])
  if (!rows[0]) return { state: 'expired' }
  if (!rows[0].answer) return { state: 'waiting' }
  const taken = await pool.query('DELETE FROM auth.telegram_requests WHERE id = $1 RETURNING *', [id])
  const row = taken.rows[0]
  if (!row) return { state: 'expired' }
  if (row.answer !== 'yes') return { state: 'refused' }
  return {
    state: 'confirmed', telegramId: row.telegram_id, telegramName: row.telegram_name, telegramUsername: row.telegram_username,
    userId: row.user_id, inviteHash: row.invite_hash, name: row.name,
  }
}

const EXPIRED = 'Ta prośba wygasła. Wróć do aplikacji i zacznij jeszcze raz.'

interface Update {
  message?: { chat?: { id: number; type: string }; text?: string }
  callback_query?: {
    id: string; data?: string
    from?: { id: number; first_name?: string; username?: string }
    message?: { message_id: number; chat: { id: number } }
  }
}

export async function handleUpdate(update: Update): Promise<void> {
  if (update.callback_query) return handlePress(update.callback_query)
  const chat = update.message?.chat
  if (chat?.type !== 'private') return
  const say = (text: string, buttons: object[]) =>
    call('sendMessage', { chat_id: chat.id, text, reply_markup: { inline_keyboard: [buttons] } })
  const open = { text: 'Otwórz Song Steward', url: config.publicUrl }

  const id = /^\/start ([\w-]{16,64})$/.exec(update.message?.text ?? '')?.[1]
  if (!id) {
    await say('Cześć! Pomagam zalogować się do Song Steward. Zacznij w aplikacji.', [open])
    return
  }
  const { rows } = await pool.query(
    `SELECT r.code, u.name, r.name AS request FROM auth.telegram_requests r LEFT JOIN auth.users u ON u.id = r.user_id
      WHERE r.id = $1 AND r.answer IS NULL AND r.${VALID}`, [id])
  if (!rows[0]) {
    await say(EXPIRED, [open])
    return
  }
  const { code, name, request } = rows[0]
  const question = name
    ? `Połączyć ten Telegram z kontem „${name}" w Song Steward?`
    : request ? `Poprosić o dostęp do Song Steward jako „${request}"?`
    : 'Ktoś chce się zalogować do Song Steward na Twoje konto.'
  await say(`${question}\n\nNa ekranie aplikacji powinien być numer ${code}. Jeśli jest inny albo to nie Ty, wybierz „Nie".`, [
    { text: 'Tak, to ja', callback_data: `yes:${id}` },
    { text: 'Nie', callback_data: `no:${id}` },
  ])
}

async function handlePress(press: NonNullable<Update['callback_query']>): Promise<void> {
  const [, decision, requested] = /^(approve|reject):([0-9a-f-]{36})$/.exec(press.data ?? '') ?? []
  // Przyciski dostaje tylko administrator, ale o prawie do decyzji rozstrzyga baza w chwili kliknięcia.
  if (requested && press.from && await isAdminTelegram(String(press.from.id))) {
    const name = await decide(requested, decision === 'approve')
    const text = !name ? 'Ta prośba jest już załatwiona.'
      : decision === 'approve' ? `Zaakceptowano: ${name}. Prowadzącego przypiszesz w Ustawieniach.` : `Odrzucono: ${name}.`
    if (press.message) {
      await call('editMessageText', { chat_id: press.message.chat.id, message_id: press.message.message_id, text }).catch(() => {})
    }
  }
  const [, answer, id] = /^(yes|no):([\w-]{16,64})$/.exec(press.data ?? '') ?? []
  if (id && press.from) {
    const { rowCount } = await pool.query(
      `UPDATE auth.telegram_requests SET answer = $2, telegram_id = $3, telegram_name = $4, telegram_username = $5
        WHERE id = $1 AND answer IS NULL AND ${VALID}`,
      // Imię w Telegramie jest dowolne, więc bez `@`: nie może udawać nazwy konta.
      [id, answer, String(press.from.id), press.from.username ? `@${press.from.username}` : press.from.first_name?.replaceAll('@', '') ?? null,
        press.from.username?.toLowerCase() ?? null],
    )
    const text = !rowCount ? EXPIRED
      : answer === 'yes' ? 'Gotowe. Wróć do Song Steward.' : 'Odrzucone. Nikt nie został zalogowany.'
    if (press.message) {
      // Nowa treść zabiera przyciski, więc nie da się odpowiedzieć drugi raz.
      await call('editMessageText', { chat_id: press.message.chat.id, message_id: press.message.message_id, text }).catch(() => {})
    }
  }
  await call('answerCallbackQuery', { callback_query_id: press.id }).catch(() => {})
}
