import './env.ts'
import assert from 'node:assert/strict'
import { after, before, beforeEach, mock, test } from 'node:test'
import nodemailer from 'nodemailer'
import { SoftwarePasskey } from './passkey.ts'

// Poczta i Telegram są udawane; baza i PostgREST prawdziwe (tests/docker-compose.yml).
const mails: { to: string; text: string }[] = []
mock.method(nodemailer, 'createTransport', () => ({ sendMail: async (mail: { to: string; text: string }) => { mails.push(mail) } }))

const telegramCalls: { method: string; body: any }[] = []
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const method = /api\.telegram\.org\/bot[^/]+\/(\w+)/.exec(String(url))?.[1]
  if (!method) return realFetch(url, init)
  telegramCalls.push({ method, body: JSON.parse(String(init?.body ?? '{}')) })
  return Response.json({ ok: true, result: method === 'getMe' ? { username: 'test_bot' } : {} })
}

const { app } = await import('../server/app.ts')
const { hashOf, pool } = await import('../server/db.ts')
const { createInvite } = await import('../server/invites.ts')
const { connectBot } = await import('../server/telegram.ts')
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
const press = (id: string, answer: 'yes' | 'no', from: number) =>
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
