import crypto from 'node:crypto'
import { Encrypter } from 'age-encryption'
import { config, driveReady } from './config.ts'
import { hashOf, newKey, pool } from './db.ts'
import { Refusal } from './errors.ts'

// Kopie bazy na Dysku Google. Są szyfrowane kluczem publicznym (`age`), którego
// prywatna połowa jest tylko u właściciela, więc ani Google, ani ten serwer ich nie odczyta.

const FOLDER = 'application/vnd.google-apps.folder'
const API = 'https://www.googleapis.com/drive/v3/files'
const redirectUri = () => `${config.publicUrl}/api/drive/callback`

async function google<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) })
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({})) as { error?: string | { message?: string } }
    throw new Error(`Google ${response.status}: ${typeof error === 'string' ? error : error?.message ?? 'nieznany błąd'}`)
  }
  return (response.status === 204 ? {} : await response.json()) as T
}

const token = (params: Record<string, string>) => google<{ access_token: string; refresh_token?: string }>('https://oauth2.googleapis.com/token', {
  method: 'POST',
  body: new URLSearchParams({ client_id: config.google.id, client_secret: config.google.secret, ...params }),
})

/** Adres zgody Google. `state` jest jednorazowy i wydany administratorowi, więc powrót nie wymaga ciasteczka. */
export async function connectUrl(adminId: string): Promise<string> {
  if (!driveReady) throw new Refusal(409, 'Dysk Google nie jest jeszcze skonfigurowany na serwerze.')
  const state = newKey()
  await pool.query('INSERT INTO auth.challenges (challenge, user_id) VALUES ($1, $2)', [`drive:${hashOf(state)}`, adminId])
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: config.google.id, redirect_uri: redirectUri(), response_type: 'code', state,
    scope: 'https://www.googleapis.com/auth/drive.file', access_type: 'offline', prompt: 'consent select_account',
  })}`
}

export async function finishConnect(state: string, code: string): Promise<void> {
  const { rowCount } = await pool.query(
    `DELETE FROM auth.challenges c USING auth.users u
      WHERE c.challenge = $1 AND c.created_at > now() - interval '10 minutes' AND u.id = c.user_id AND u.is_admin AND u.blocked_at IS NULL`,
    [`drive:${hashOf(state)}`])
  if (!rowCount) throw new Refusal(400, 'To połączenie wygasło. Zacznij jeszcze raz w Ustawieniach.')
  const { access_token, refresh_token } = await token({ code, redirect_uri: redirectUri(), grant_type: 'authorization_code' })
  if (!refresh_token) throw new Error('Google nie dał stałego dostępu')
  const auth = { Authorization: `Bearer ${access_token}` }
  // Po ponownym połączeniu wracamy do tego samego folderu, zamiast zakładać drugi.
  const found = await google<{ files: { id: string; webViewLink: string }[] }>(
    `${API}?${new URLSearchParams({ q: `mimeType='${FOLDER}' and trashed=false and appProperties has { key='song-steward' and value='backups' }`, fields: 'files(id,webViewLink)' })}`, { headers: auth })
  const folder = found.files[0] ?? await google<{ id: string; webViewLink: string }>(`${API}?fields=id,webViewLink`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Song Steward - kopie zapasowe', mimeType: FOLDER, appProperties: { 'song-steward': 'backups' } }),
  })
  const about = await google<{ user?: { emailAddress?: string } }>('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { headers: auth })
  await pool.query(
    `INSERT INTO auth.drive (refresh_token, folder_id, folder_url, account) VALUES ($1, $2, $3, $4)
     ON CONFLICT (only_row) DO UPDATE SET refresh_token = $1, folder_id = $2, folder_url = $3, account = $4, connected_at = now()`,
    [refresh_token, folder.id, folder.webViewLink, about.user?.emailAddress ?? null])
}

/** 7 ostatnich dni, 4 ostatnie niedziele i 12 pierwszych dni miesiąca, tak jak w Aurorze. Zwraca pliki do usunięcia. */
export function expired<T extends { name: string; createdTime: string }>(files: T[]): T[] {
  const sorted = files.filter(f => dateOf(f)).sort((a, b) => dateOf(b)!.localeCompare(dateOf(a)!) || b.createdTime.localeCompare(a.createdTime))
  const newest = sorted.filter((f, i) => i === 0 || dateOf(f) !== dateOf(sorted[i - 1]))
  const keep = new Set([
    ...newest.slice(0, 7),
    ...newest.filter(f => new Date(dateOf(f)!).getUTCDay() === 0).slice(0, 4),
    ...newest.filter(f => dateOf(f)!.endsWith('-01')).slice(0, 12),
  ])
  return sorted.filter(f => !keep.has(f))
}
const dateOf = (f: { name: string }) => /^song-steward-(\d{4}-\d{2}-\d{2})\.sql\.gz\.age$/.exec(f.name)?.[1] ?? null

export async function encrypt(data: Uint8Array): Promise<Uint8Array> {
  const encrypter = new Encrypter()
  encrypter.addRecipient(config.ageRecipient)
  return encrypter.encrypt(data)
}

/** Szyfruje i wysyła kopię, sprawdza sumę kontrolną i dopiero wtedy sprząta stare. `false` = Dysk niepołączony. */
export async function uploadBackup(dump: Uint8Array, date: string): Promise<boolean> {
  const { rows: [drive] } = await pool.query('SELECT refresh_token, folder_id FROM auth.drive')
  if (!drive || !driveReady) return false
  const data = Buffer.from(await encrypt(dump))
  const { access_token } = await token({ refresh_token: drive.refresh_token, grant_type: 'refresh_token' })
  const auth = { Authorization: `Bearer ${access_token}` }
  const boundary = newKey()
  const meta = { name: `song-steward-${date}.sql.gz.age`, parents: [drive.folder_id] }
  const file = await google<{ id: string; webViewLink: string; md5Checksum: string }>(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink,md5Checksum', {
      method: 'POST',
      headers: { ...auth, 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
        data, Buffer.from(`\r\n--${boundary}--`),
      ]),
    })
  if (file.md5Checksum !== crypto.createHash('md5').update(data).digest('hex')) throw new Error('Kopia na Dysku różni się od wysłanej')
  await pool.query('INSERT INTO auth.backups (file_id, url, size) VALUES ($1, $2, $3)', [file.id, file.webViewLink, data.length])

  // Kopia jest już bezpieczna, więc kłopot ze sprzątaniem to nie jest nieudana kopia.
  try {
    const list = await google<{ files: { id: string; name: string; createdTime: string }[] }>(
      `${API}?${new URLSearchParams({ q: `'${drive.folder_id}' in parents and trashed=false`, fields: 'files(id,name,createdTime)', pageSize: '200' })}`, { headers: auth })
    for (const old of expired(list.files)) {
      await google(`${API}/${old.id}`, { method: 'DELETE', headers: auth })
      await pool.query('DELETE FROM auth.backups WHERE file_id = $1', [old.id])
    }
  } catch (err) {
    console.error('[kopie] sprzątanie:', (err as Error).message)
  }
  return true
}

export async function backupStatus() {
  const { rows: [drive] } = await pool.query('SELECT folder_url AS "folderUrl", account FROM auth.drive')
  const { rows } = await pool.query(
    `SELECT id::text, created_at AS "createdAt", url, size::int FROM auth.backups WHERE error IS NULL ORDER BY created_at DESC LIMIT 10`)
  const { rows: [last] } = await pool.query('SELECT error, created_at AS "createdAt" FROM auth.backups ORDER BY id DESC LIMIT 1')
  return { available: driveReady, drive: drive ?? null, backups: rows, failure: last?.error ? last : null }
}
