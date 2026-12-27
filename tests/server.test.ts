import { backupKey } from './env.ts'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { after, before, beforeEach, mock, test } from 'node:test'
import { Decrypter } from 'age-encryption'
import nodemailer from 'nodemailer'
import { SoftwarePasskey } from './passkey.ts'

// Poczta i Telegram są udawane; baza i PostgREST prawdziwe (tests/docker-compose.yml).
const mails: { to: string; text: string }[] = []
mock.method(nodemailer, 'createTransport', () => ({ sendMail: async (mail: { to: string; text: string }) => { mails.push(mail) } }))

const telegramCalls: { method: string; body: any }[] = []
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  if (String(url).includes('googleapis.com')) return googleDrive(String(url), init)
  const method = /api\.telegram\.org\/bot[^/]+\/(\w+)/.exec(String(url))?.[1]
  if (!method) return realFetch(url, init)
  telegramCalls.push({ method, body: JSON.parse(String(init?.body ?? '{}')) })
  return Response.json({ ok: true, result: method === 'getMe' ? { username: 'test_bot' } : {} })
}

// Udawany Dysk Google: pamięta pliki i liczy sumy kontrolne jak prawdziwy.
const drive = { files: [] as { id: string; name: string; createdTime: string; data: Buffer }[], corrupt: false, deleted: [] as string[] }
async function googleDrive(url: string, init?: RequestInit): Promise<Response> {
  if (url.includes('/token')) return Response.json({ access_token: 'dostep', refresh_token: 'staly' })
  if (url.includes('/about')) return Response.json({ user: { emailAddress: 'szef@zbor.test' } })
  if (url.includes('/upload/')) {
    const body = Buffer.from(init!.body as Uint8Array)
    const parts = body.toString('latin1').split('\r\n\r\n')
    const meta = JSON.parse(parts[1].split('\r\n--')[0])
    const start = body.indexOf('application/octet-stream\r\n\r\n') + 28
    const data = body.subarray(start, body.lastIndexOf('\r\n--'))
    const id = `plik${drive.files.length}`
    drive.files.push({ id, name: meta.name, createdTime: new Date().toISOString(), data })
    const md5Checksum = drive.corrupt ? 'inna' : crypto.createHash('md5').update(data).digest('hex')
    return Response.json({ id, webViewLink: `https://drive.google.com/${id}`, md5Checksum })
  }
  if (init?.method === 'DELETE') {
    drive.deleted.push(url.split('/').at(-1)!)
    return new Response(null, { status: 204 })
  }
  if (init?.method === 'POST') return Response.json({ id: 'folder', webViewLink: 'https://drive.google.com/folder' })
  return Response.json({ files: url.includes('appProperties') ? [] : drive.files })
}

const { app } = await import('../server/app.ts')
const { hashOf, pool } = await import('../server/db.ts')
const { createInvite } = await import('../server/invites.ts')
const { connectBot } = await import('../server/bot.ts')
const { expired, connectUrl, finishConnect, uploadBackup } = await import('../server/drive.ts')
const { createUser } = await import('../server/users.ts')

/** Przeglądarka: pamięta ciasteczko i wysyła je dalej. */
class Browser {
  cookie = ''
  async call(method: string, path: string, body?: object, headers: Record<string, string> = {}) {
    const response = await app.request(`http://localhost:3000${path}`, {
      method, body: body && JSON.stringify(body),
      headers: { origin: 'http://localhost:3000', cookie: this.cookie, 'content-type': 'application/json', ...headers },
    })
    const set = response.headers.get('set-cookie')
    if (set) this.cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0]
    const text = await response.text()
    return { status: response.status, headers: response.headers, data: text ? JSON.parse(text) : null }
  }
  post = (path: string, body: object = {}) => this.call('POST', path, body)
  me = async () => (await this.call('GET', '/api/me')).data.user
}

const keyOf = (inviteUrl: string) => inviteUrl.split('/#/invite/')[1]

async function join(browser: Browser, inviteUrl: string, passkey = new SoftwarePasskey()) {
  const invite = keyOf(inviteUrl)
  const { data } = await browser.post('/api/account/passkey/options', { invite })
  const result = await browser.post('/api/account/passkey', { invite, response: passkey.register(data) })
  return { result, passkey }
}

async function admin() {
  const browser = new Browser()
  const id = await createUser({ name: 'Admin', email: null, leaderId: null }, true)
  await join(browser, await createInvite(id))
  return { browser, id }
}

const secret = hashOf('song-steward-webhook:123456:test')
const fromTelegram = (update: object) =>
  new Browser().call('POST', '/api/telegram', update, { 'x-telegram-bot-api-secret-token': secret, origin: '' })
const press = (id: string, answer: 'yes' | 'no' | 'approve' | 'reject', from: number) =>
  fromTelegram({ callback_query: { id: '1', data: `${answer}:${id}`, from: { id: from, username: 'edwin' }, message: { message_id: 1, chat: { id: from } } } })

before(connectBot)
beforeEach(async () => {
  mails.length = 0
  telegramCalls.length = 0
  await pool.query('DELETE FROM auth.users')
  await pool.query('DELETE FROM auth.email_codes')
  await pool.query('DELETE FROM auth.telegram_requests')
  await pool.query('DELETE FROM auth.challenges')
})
after(() => pool.end())

test('bez logowania nie ma dostępu do niczego', async () => {
  const stranger = new Browser()
  assert.equal(await stranger.me(), null)
  for (const path of ['/rest/v1/songs', '/api/users', '/api/account']) {
    assert.equal((await stranger.call('GET', path)).status, 401, path)
  }
  stranger.cookie = 'ss_session=zgadywanka'
  assert.equal((await stranger.call('GET', '/rest/v1/songs')).status, 401)
})

test('PostgREST bez tokenu od serwera nic nie daje, a schemat auth jest niewidoczny', async () => {
  assert.equal((await realFetch('http://127.0.0.1:54391/songs')).status, 401)
  const { browser } = await admin()
  const response = await browser.call('GET', '/rest/v1/users', undefined, { 'accept-profile': 'auth' })
  assert.equal(response.status, 404)
  assert.notEqual((await browser.call('GET', '/rest/v1/schema_migrations')).status, 200)
})

test('zapis z obcej strony jest odrzucany', async () => {
  const { browser } = await admin()
  for (const origin of ['https://zla-strona.test', '']) {
    assert.equal((await browser.call('POST', '/api/logout', {}, { origin })).status, 403)
    assert.equal((await browser.call('DELETE', '/rest/v1/songs?id=not.is.null', undefined, { origin })).status, 403)
  }
  assert.ok(await browser.me())
})

test('zaproszenie: klucz, sesja, jednorazowość, ponowne logowanie i wylogowanie', async () => {
  const id = await createUser({ name: 'Edwin', email: null, leaderId: null })
  const url = await createInvite(id)
  const browser = new Browser()
  assert.equal((await browser.post('/api/invite', { invite: keyOf(url) })).data.name, 'Edwin')
  const { result, passkey } = await join(browser, url)
  assert.equal(result.status, 200)
  assert.equal((await browser.me()).name, 'Edwin')
  assert.equal((await new Browser().post('/api/invite', { invite: keyOf(url) })).status, 404)

  await browser.post('/api/logout')
  assert.equal(await browser.me(), null)

  const options = (await browser.post('/api/login/passkey/options')).data
  const response = passkey.login(options)
  assert.equal((await browser.post('/api/login/passkey', { response })).status, 200)
  assert.equal((await browser.me()).name, 'Edwin')
  // Ta sama odpowiedź drugi raz (podsłuchana) nie działa.
  assert.equal((await new Browser().post('/api/login/passkey', { response })).status, 400)
})

test('klucz z podrobionej strony, z cudzym podpisem albo nieznany nie loguje', async () => {
  const { browser } = await admin()
  const { data } = await browser.post('/api/account/passkey/options')
  assert.equal((await browser.post('/api/account/passkey', { response: new SoftwarePasskey('https://podrobka.test').register(data) })).status, 400)

  const id = await createUser({ name: 'Edwin', email: null, leaderId: null })
  const { passkey } = await join(new Browser(), await createInvite(id))
  const thief = new SoftwarePasskey()
  thief.id = passkey.id
  thief.counter = 100
  for (const key of [thief, new SoftwarePasskey()]) {
    const stranger = new Browser()
    const options = (await stranger.post('/api/login/passkey/options')).data
    assert.equal((await stranger.post('/api/login/passkey', { response: key.login(options) })).status, 400)
    assert.equal(await stranger.me(), null)
  }
})

test('Telegram: podpięcie z zaproszenia, logowanie, odmowa i obce konto', async () => {
  const id = await createUser({ name: 'Edwin', email: null, leaderId: null })
  const browser = new Browser()
  const invite = keyOf(await createInvite(id))
  const link = (await browser.post('/api/account/telegram', { invite })).data
  assert.match(link.url, /^https:\/\/t\.me\/test_bot\?start=/)
  assert.equal((await browser.post('/api/telegram/answer', link)).data.state, 'waiting')

  await fromTelegram({ message: { chat: { id: 7, type: 'private' }, text: `/start ${link.id}` } })
  const question = telegramCalls.find(c => c.method === 'sendMessage')!
  assert.ok(question.body.text.includes(link.code) && question.body.text.includes('Edwin'))
  await press(link.id, 'yes', 7)
  // Kto zna tylko id z linku, a nie klucz urządzenia, nie odbierze sesji.
  assert.equal((await new Browser().post('/api/telegram/answer', { id: link.id, key: 'zly' })).data.state, 'expired')
  assert.equal((await browser.post('/api/telegram/answer', link)).data.state, 'confirmed')
  assert.equal((await browser.me()).name, 'Edwin')

  const login = async (answer: 'yes' | 'no', from: number) => {
    const device = new Browser()
    const request = (await device.post('/api/login/telegram')).data
    await press(request.id, answer, from)
    return { device, state: (await device.post('/api/telegram/answer', request)).data.state }
  }
  const good = await login('yes', 7)
  assert.equal(good.state, 'confirmed')
  assert.equal((await good.device.me()).name, 'Edwin')
  assert.equal((await login('no', 7)).state, 'refused')
  const other = await login('yes', 8)
  assert.equal(other.state, 'unknown')
  assert.equal(await other.device.me(), null)
})

test('Telegram: zajęte konto nie zużywa zaproszenia, a webhook wymaga sekretu', async () => {
  const first = await createUser({ name: 'Edwin', email: null, leaderId: null })
  await pool.query(`UPDATE auth.users SET telegram_id = '7' WHERE id = $1`, [first])
  const invite = keyOf(await createInvite(await createUser({ name: 'Ruben', email: null, leaderId: null })))
  const browser = new Browser()
  const link = (await browser.post('/api/account/telegram', { invite })).data
  await press(link.id, 'yes', 7)
  assert.equal((await browser.post('/api/telegram/answer', link)).data.state, 'taken')
  assert.equal(await browser.me(), null)
  assert.equal((await browser.post('/api/invite', { invite })).status, 200)
  assert.equal((await browser.call('POST', '/api/telegram', {}, { 'x-telegram-bot-api-secret-token': 'zly' })).status, 404)
})

test('e-mail: kod loguje raz, pomyłki są liczone, obcy adres nic nie zdradza', async () => {
  await createUser({ name: 'Edwin', email: 'edwin@zbor.test', leaderId: null })
  const browser = new Browser()
  const request = (await browser.post('/api/login/email', { email: 'Edwin@Zbor.test' })).data
  const code = /\d{6}/.exec(mails[0].text)![0]
  const wrong = code === '000000' ? '111111' : '000000'
  assert.equal((await browser.post('/api/login/email/verify', { ...request, code: wrong })).status, 400)
  assert.equal((await browser.post('/api/login/email/verify', { ...request, key: 'inne-urzadzenie', code })).status, 400)
  assert.equal((await browser.post('/api/login/email/verify', { ...request, code })).status, 200)
  assert.equal((await browser.me()).name, 'Edwin')
  assert.equal((await new Browser().post('/api/login/email/verify', { ...request, code })).status, 400)

  const guess = (await browser.post('/api/login/email', { email: 'edwin@zbor.test' })).data
  const second = /\d{6}/.exec(mails[1].text)![0]
  const miss = second === '000000' ? '111111' : '000000'
  for (let i = 0; i < 5; i++) await browser.post('/api/login/email/verify', { ...guess, code: miss })
  assert.equal((await new Browser().post('/api/login/email/verify', { ...guess, code: second })).status, 400)

  const unknown = await browser.post('/api/login/email', { email: 'obcy@zbor.test' })
  assert.equal(unknown.status, 200)
  assert.deepEqual(Object.keys(unknown.data), Object.keys(guess))
  assert.equal(mails.length, 2)

  for (let i = 0; i < 6; i++) await browser.post('/api/login/email', { email: 'edwin@zbor.test' })
  assert.equal(mails.length, 5, 'najwyżej 5 maili na godzinę do jednej osoby')
})

test('zwykły użytkownik nie zarządza kontami', async () => {
  const id = await createUser({ name: 'Edwin', email: null, leaderId: null })
  const other = await createUser({ name: 'Ruben', email: null, leaderId: null })
  const browser = new Browser()
  await join(browser, await createInvite(id))
  const input = { name: 'X', email: null, leaderId: null }
  for (const [method, path, body] of [
    ['GET', '/api/users'], ['POST', '/api/users', input], ['PUT', `/api/users/${other}`, input],
    ['POST', `/api/users/${other}/invite`, {}], ['POST', `/api/users/${other}/block`, { blocked: true }],
    ['POST', `/api/users/${other}/logout`, {}], ['DELETE', `/api/users/${other}`],
  ] as [string, string, object?][]) {
    assert.equal((await browser.call(method, path, body)).status, 403, `${method} ${path}`)
  }
})

test('administrator: zaproszenie, blokada odcina od razu, odblokowanie, usunięcie', async () => {
  const { browser: boss, id: bossId } = await admin()
  const { data: leader } = await boss.call('POST', '/rest/v1/worship_leaders?select=id', { name: `Prowadzący ${Date.now()}` },
    { prefer: 'return=representation', accept: 'application/vnd.pgrst.object+json' })
  const created = await boss.post('/api/users', { name: 'Edwin', email: 'EDWIN@zbor.test', leaderId: leader.id })
  assert.equal(created.status, 200)
  assert.equal((await boss.post('/api/users', { name: 'Inny', email: 'edwin@zbor.test', leaderId: null })).status, 409)
  assert.equal((await boss.post('/api/users', { name: 'Inny', email: null, leaderId: leader.id })).status, 409)

  const edwin = new Browser()
  await join(edwin, created.data.inviteUrl)
  assert.equal((await edwin.me()).leader.id, leader.id)
  assert.equal((await edwin.call('GET', '/rest/v1/songs')).status, 200)

  const { id } = created.data
  const url = (await boss.post(`/api/users/${id}/invite`)).data.inviteUrl
  await boss.post(`/api/users/${id}/block`, { blocked: true })
  assert.equal((await edwin.call('GET', '/rest/v1/songs')).status, 401)
  assert.equal((await new Browser().post('/api/invite', { invite: keyOf(url) })).status, 404)
  assert.equal((await boss.post(`/api/users/${id}/invite`)).status, 409)
  await boss.post(`/api/users/${id}/block`, { blocked: false })
  assert.equal((await boss.post(`/api/users/${id}/invite`)).status, 200)

  assert.equal((await boss.post(`/api/users/${bossId}/block`, { blocked: true })).status, 409)
  assert.equal((await boss.call('DELETE', `/api/users/${bossId}`)).status, 409)
  assert.equal((await boss.call('DELETE', `/api/users/${id}`)).status, 200)
  const left = await boss.call('GET', `/rest/v1/worship_leaders?id=eq.${leader.id}&select=auth_user_id`)
  assert.deepEqual(left.data, [{ auth_user_id: null }])
})

test('ostatniego sposobu logowania nie da się usunąć', async () => {
  const { browser } = await admin()
  const [passkey] = (await browser.call('GET', '/api/account')).data.passkeys
  assert.equal((await browser.call('DELETE', `/api/account/passkey/${passkey.id}`)).status, 409)
  const link = (await browser.post('/api/account/telegram')).data
  await press(link.id, 'yes', 9)
  await browser.post('/api/telegram/answer', link)
  assert.equal((await browser.call('DELETE', `/api/account/passkey/${passkey.id}`)).status, 200)
  assert.equal((await browser.call('DELETE', '/api/account/telegram')).status, 409)
})

test('dane: zapis, błąd unikalności i funkcja statystyk działają przez PostgREST', async () => {
  const { browser } = await admin()
  const name = `Miejsce ${Date.now()}`
  assert.equal((await browser.post('/rest/v1/locations', { name })).status, 201)
  const again = await browser.post('/rest/v1/locations', { name })
  assert.equal(again.status, 409)
  assert.equal(again.data.code, '23505')   // na tym kodzie opiera się komunikat w Ustawieniach
  assert.equal((await browser.call('DELETE', `/rest/v1/locations?name=eq.${encodeURIComponent(name)}`)).status, 204)
  assert.equal((await browser.post('/rest/v1/rpc/get_top_sung', { p_limit: 5 })).status, 200)
})

// ── Prośby o dostęp ──────────────────────────────────────────────

async function adminWithTelegram() {
  const boss = await admin()
  await pool.query("UPDATE auth.users SET telegram_id = '1' WHERE id = $1", [boss.id])
  return boss
}
const pendingId = async (name: string) => (await pool.query('SELECT id FROM auth.users WHERE name = $1 AND requested_at IS NOT NULL', [name])).rows[0]?.id
const settle = () => new Promise(resolve => setTimeout(resolve, 60))   // powiadomienia idą w tle

async function askWithPasskey(name: string) {
  const browser = new Browser()
  const passkey = new SoftwarePasskey()
  const options = await browser.post('/api/request/passkey/options', { name })
  const result = await browser.post('/api/request/passkey', { response: passkey.register(options.data) })
  await settle()
  return { browser, passkey, result }
}

test('prośba kluczem: nic nie otwiera, administrator dostaje pytanie, akceptacja wpuszcza', async () => {
  await adminWithTelegram()
  const { browser, passkey, result } = await askWithPasskey('Jan Nowy')
  assert.equal(result.status, 200)
  assert.deepEqual((await browser.call('GET', '/api/me')).data, { user: null, pending: true })
  for (const path of ['/rest/v1/songs', '/api/account', '/api/users', '/api/backups']) {
    assert.equal((await browser.call('GET', path)).status, 401, path)
  }
  // Ponowne logowanie tym kluczem też nie omija akceptacji.
  const again = new Browser()
  await again.post('/api/login/passkey', { response: passkey.login((await again.post('/api/login/passkey/options')).data) })
  assert.equal((await again.call('GET', '/rest/v1/songs')).status, 401)

  const id = await pendingId('Jan Nowy')
  const question = telegramCalls.find(c => c.method === 'sendMessage' && c.body.chat_id === 1)!
  assert.ok(question.body.text.includes('Jan Nowy'))
  assert.equal(question.body.reply_markup.inline_keyboard[0][0].callback_data, `approve:${id}`)

  await press(id, 'approve', 99)   // ktoś obcy
  assert.equal(await browser.me(), null)
  await press(id, 'approve', 1)
  assert.equal((await browser.me()).name, 'Jan Nowy')
  assert.equal((await browser.me()).isAdmin, false)
  assert.equal((await browser.call('GET', '/rest/v1/songs')).status, 200)
  await press(id, 'reject', 1)     // spóźnione kliknięcie nie usuwa przyjętego konta
  assert.equal((await browser.me()).name, 'Jan Nowy')
})

test('prośba: odrzucenie usuwa konto, a czekający nie zaakceptuje sam siebie', async () => {
  const { browser: boss } = await adminWithTelegram()
  const { browser } = await askWithPasskey('Jan Nowy')
  const id = await pendingId('Jan Nowy')
  assert.equal((await browser.post(`/api/users/${id}/decide`, { approve: true })).status, 401)
  assert.equal((await boss.call('GET', '/api/users')).data[0].name, 'Jan Nowy')
  assert.equal((await boss.post(`/api/users/${id}/decide`, { approve: false })).status, 200)
  assert.deepEqual((await browser.call('GET', '/api/me')).data, { user: null, pending: false })
  assert.equal((await boss.post(`/api/users/${id}/decide`, { approve: true })).status, 409)
})

test('prośba przez Telegram i e-mail; kto ma konto, po prostu się loguje', async () => {
  await adminWithTelegram()
  const viaTelegram = async () => {
    const browser = new Browser()
    const request = (await browser.post('/api/request/telegram', { name: 'Ola Telegram' })).data
    await press(request.id, 'yes', 5)
    assert.equal((await browser.post('/api/telegram/answer', request)).data.state, 'confirmed')
    return browser
  }
  const ola = await viaTelegram()
  assert.equal((await ola.call('GET', '/api/me')).data.pending, true)
  await settle()
  await press(await pendingId('Ola Telegram'), 'approve', 1)
  assert.ok(telegramCalls.some(c => c.method === 'sendMessage' && c.body.chat_id === 5 && c.body.text.includes('dostęp')))
  assert.equal((await (await viaTelegram()).me()).name, 'Ola Telegram')

  const ewa = new Browser()
  const request = (await ewa.post('/api/request/email', { name: 'Ewa Mailowa', email: 'ewa@zbor.test' })).data
  assert.equal((await ewa.call('GET', '/api/me')).data.pending, false, 'konto powstaje dopiero po potwierdzeniu adresu')
  await ewa.post('/api/login/email/verify', { ...request, code: /\d{6}/.exec(mails.at(-1)!.text)![0] })
  assert.equal((await ewa.call('GET', '/api/me')).data.pending, true)
  await press(await pendingId('Ewa Mailowa'), 'approve', 1)
  assert.equal((await ewa.me()).name, 'Ewa Mailowa')
  assert.ok(mails.at(-1)!.text.includes('zaakceptował'))
})

test('prośba: imię nie może być linkiem, a kolejka ma granicę', async () => {
  for (const name of ['', 'x', 'http://zlo.test', 'Kliknij @bot', 'A'.repeat(61)]) {
    assert.equal((await new Browser().post('/api/request/passkey/options', { name })).status, 400, name)
  }
  for (let i = 0; i < 10; i++) await createPending(i)
  assert.equal((await new Browser().post('/api/request/telegram', { name: 'Jedenasty' })).status, 429)
})
const createPending = (i: number) => pool.query('INSERT INTO auth.users (name, requested_at) VALUES ($1, now())', [`Osoba ${i}`])

// ── Kopie na Dysku Google ────────────────────────────────────────

test('Dysk: łączy tylko administrator, link powrotny działa raz', async () => {
  const { browser, id } = await admin()
  const edwin = new Browser()
  await join(edwin, await createInvite(await createUser({ name: 'Edwin', email: null, leaderId: null })))
  assert.equal((await edwin.post('/api/drive/connect')).status, 403)
  assert.equal((await edwin.call('GET', '/api/backups')).status, 403)
  const url = new URL((await browser.post('/api/drive/connect')).data.url)
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file')
  const state = url.searchParams.get('state')!
  await assert.rejects(finishConnect('zgadniety', 'kod'))
  assert.equal((await app.request(`http://localhost:3000/api/drive/callback?state=${state}&code=kod`)).status, 200)
  await assert.rejects(finishConnect(state, 'kod'))
  const status = (await browser.call('GET', '/api/backups')).data
  assert.deepEqual(status.drive, { folderUrl: 'https://drive.google.com/folder', account: 'szef@zbor.test' })
  assert.ok(await connectUrl(id))
})

test('Dysk: kopia jest zaszyfrowana, da się ją odczytać kluczem i tylko sprawdzona liczy się jako udana', async () => {
  const { browser } = await admin()
  await pool.query("INSERT INTO auth.drive (refresh_token, folder_id, folder_url) VALUES ('x', 'folder', 'u') ON CONFLICT DO NOTHING")
  await pool.query('DELETE FROM auth.backups')
  drive.files = []
  const dump = crypto.randomBytes(5000)
  assert.equal(await uploadBackup(dump, '2027-01-31'), true)
  const [file] = drive.files
  assert.equal(file.name, 'song-steward-2027-01-31.sql.gz.age')
  assert.equal(file.data.includes(dump.subarray(0, 32)), false)
  const decrypter = new Decrypter()
  decrypter.addIdentity(backupKey)
  assert.deepEqual(Buffer.from(await decrypter.decrypt(new Uint8Array(file.data))), dump)
  drive.corrupt = true
  await assert.rejects(uploadBackup(dump, '2027-02-01'))
  drive.corrupt = false
  assert.equal((await browser.call('GET', '/api/backups')).data.backups.length, 1)
})

test('Dysk: zostaje 7 dni, 4 niedziele i 12 początków miesiąca; obcych plików nie rusza', () => {
  const files = Array.from({ length: 420 }, (_, i) => {
    const date = new Date(Date.UTC(2027, 5, 30) - i * 86_400_000).toISOString().slice(0, 10)
    return { name: `song-steward-${date}.sql.gz.age`, createdTime: date }
  })
  const old = new Set(expired([...files, { name: 'notatki.txt', createdTime: '2020' }]).map(f => f.name))
  const kept = files.filter(f => !old.has(f.name)).map(f => f.name.slice(13, 23))
  assert.equal(old.has('notatki.txt'), false)
  assert.deepEqual(kept.slice(0, 7), ['2027-06-30', '2027-06-29', '2027-06-28', '2027-06-27', '2027-06-26', '2027-06-25', '2027-06-24'])
  assert.deepEqual(kept.filter(d => new Date(d).getUTCDay() === 0).slice(0, 4), ['2027-06-27', '2027-06-20', '2027-06-13', '2027-06-06'])
  assert.equal(kept.filter(d => d.endsWith('-01')).length, 12)
  const twice = expired([{ name: files[0].name, createdTime: 'b' }, { name: files[0].name, createdTime: 'a' }])
  assert.deepEqual(twice.map(f => f.createdTime), ['a'])
})
