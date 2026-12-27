import { config } from './config.ts'
import { hashOf } from './db.ts'

/** Wynika z tokenu bota, więc nie ma drugiego sekretu do pilnowania. */
export const webhookSecret = () => hashOf(`song-steward-webhook:${config.telegramToken}`)

export async function call(method: string, body: object = {}): Promise<Record<string, unknown>> {
  let answer: { ok?: boolean; result?: unknown; description?: string }
  try {
    const response = await fetch(`https://api.telegram.org/bot${config.telegramToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    })
    answer = await response.json() as typeof answer
  } catch {
    // Adres zawiera token, więc oryginalny błąd nie może trafić do logów.
    throw new Error(`Telegram nie odpowiada (${method})`)
  }
  if (answer.ok !== true) throw new Error(`Telegram odrzucił ${method}: ${answer.description ?? '?'}`)
  return (answer.result ?? {}) as Record<string, unknown>
}

let name: string | null = null
export const botName = () => name

/** Powtarzane przy każdym starcie, bo adres aplikacji mógł się zmienić. */
export async function connectBot(): Promise<void> {
  name = String((await call('getMe')).username)
  await call('setWebhook', {
    url: `${config.publicUrl}/api/telegram`,
    secret_token: webhookSecret(),
    allowed_updates: ['message', 'callback_query'],
  })
  console.log(`[telegram] bot @${name} połączony`)
}

/** Wiadomość, której brak nie może przerwać właściwej operacji. */
export async function tell(telegramId: string, text: string, buttons: object[] = []): Promise<void> {
  if (!config.telegramToken) return
  await call('sendMessage', { chat_id: Number(telegramId), text, reply_markup: { inline_keyboard: [buttons] } })
    .catch(err => console.error('[telegram]', (err as Error).message))
}
