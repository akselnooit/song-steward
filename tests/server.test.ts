import { backupKey } from './env.ts'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'
import { Decrypter } from 'age-encryption'
import { SoftwarePasskey } from './passkey.ts'

// Telegram i Google są udawane; baza i PostgREST prawdziwe (tests/docker-compose.yml).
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

const { admin, Browser, join, keyOf } = await import('./browser.ts')
const { hashOf, pool } = await import('../server/db.ts')
const { calendarKey } = await import('../server/calendar.ts')
const { createInvite } = await import('../server/invites.ts')
const { app } = await import('../server/app.ts')
const { connectBot } = await import('../server/bot.ts')
const { expired, connectUrl, finishConnect, uploadBackup } = await import('../server/drive.ts')
const { createUser } = await import('../server/users.ts')

const secret = hashOf('song-steward-webhook:123456:test')
const fromTelegram = (update: object) =>
  new Browser().call('POST', '/api/telegram', update, { 'x-telegram-bot-api-secret-token': secret, origin: '' })
const press = (id: string, answer: 'yes' | 'no' | 'approve' | 'reject', from: number) =>
  fromTelegram({ callback_query: { id: '1', data: `${answer}:${id}`, from: { id: from, username: 'edwin' }, message: { message_id: 1, chat: { id: from } } } })

before(connectBot)
beforeEach(async () => {
  telegramCalls.length = 0
  await pool.query('DELETE FROM auth.users')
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
  const id = await createUser({ name: 'Edwin', leaderId: null })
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

  const id = await createUser({ name: 'Edwin', leaderId: null })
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
  const id = await createUser({ name: 'Edwin', leaderId: null })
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
  const first = await createUser({ name: 'Edwin', leaderId: null })
  await pool.query(`UPDATE auth.users SET telegram_id = '7' WHERE id = $1`, [first])
  const invite = keyOf(await createInvite(await createUser({ name: 'Ruben', leaderId: null })))
  const browser = new Browser()
  const link = (await browser.post('/api/account/telegram', { invite })).data
  await press(link.id, 'yes', 7)
  assert.equal((await browser.post('/api/telegram/answer', link)).data.state, 'taken')
  assert.equal(await browser.me(), null)
  assert.equal((await browser.post('/api/invite', { invite })).status, 200)
  assert.equal((await browser.call('POST', '/api/telegram', {}, { 'x-telegram-bot-api-secret-token': 'zly' })).status, 404)
})

test('Telegram: nazwa wpisana z góry wpuszcza raz, a potem liczy się identyfikator', async () => {
  const { browser: boss } = await adminWithTelegram()
  const created = await boss.post('/api/users', { name: 'Daria', telegramUsername: ' https://t.me/Daria_Test ', leaderId: null })
  assert.equal(created.status, 200)
  assert.equal(created.data.inviteUrl, null)
  assert.equal((await boss.call('GET', '/api/users')).data.find((u: any) => u.name === 'Daria').telegramUsername, 'daria_test')
  for (const telegramUsername of ['Jan Kowalski', '+48 600 100 200', 'abc', 'źrebak']) {
    assert.equal((await boss.post('/api/users', { name: 'X', telegramUsername, leaderId: null })).status, 400, telegramUsername)
  }
  assert.equal((await boss.post('/api/users', { name: 'X', telegramUsername: '@DARIA_test', leaderId: null })).status, 409)

  const login = async (from: object, path = '/api/login/telegram') => {
    const browser = new Browser()
    const request = (await browser.post(path, { name: 'Ktoś Inny' })).data
    await fromTelegram({ callback_query: { id: '1', data: `yes:${request.id}`, from } })
    return { browser, state: (await browser.post('/api/telegram/answer', request)).data.state }
  }
  // Imię udające nazwę konta nie otwiera cudzego dostępu.
  assert.equal((await login({ id: 66, first_name: '@daria_test' })).state, 'unknown')
  assert.equal((await login({ id: 66, username: 'daria_test2' })).state, 'unknown')

  // Nawet przez „Poproś o dostęp” wchodzi na przygotowane konto, bez czekania.
  const first = await login({ id: 55, username: 'Daria_Test' }, '/api/request/telegram')
  assert.equal(first.state, 'confirmed')
  assert.equal((await first.browser.me()).name, 'Daria')

  // Po zmianie nazwy dalej wchodzi, a nowy właściciel starej nazwy już nie.
  assert.equal((await (await login({ id: 55, username: 'nowa_nazwa' })).browser.me()).name, 'Daria')
  assert.equal((await login({ id: 77, username: 'daria_test' })).state, 'unknown')
  // Osoba z połączonym Telegramem nie dostanie drugiego konta.
  assert.equal((await boss.post('/api/users', { name: 'Daria 2', telegramUsername: 'daria_test', leaderId: null })).status, 409)
})

test('Telegram: zablokowane konto z nazwą wpisaną z góry nie wpuszcza', async () => {
  const id = await createUser({ name: 'Daria', telegramUsername: '@daria_test', leaderId: null })
  await pool.query('UPDATE auth.users SET blocked_at = now() WHERE id = $1', [id])
  const browser = new Browser()
  const request = (await browser.post('/api/login/telegram')).data
  await fromTelegram({ callback_query: { id: '1', data: `yes:${request.id}`, from: { id: 55, username: 'daria_test' } } })
  assert.equal((await browser.post('/api/telegram/answer', request)).status, 403)
  assert.equal(await browser.me(), null)
})

test('zwykły użytkownik nie zarządza kontami', async () => {
  const id = await createUser({ name: 'Edwin', leaderId: null })
  const other = await createUser({ name: 'Ruben', leaderId: null })
  const browser = new Browser()
  await join(browser, await createInvite(id))
  const input = { name: 'X', leaderId: null }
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
  const created = await boss.post('/api/users', { name: 'Edwin', leaderId: leader.id })
  assert.equal(created.status, 200)
  assert.equal((await boss.post('/api/users', { name: 'Inny', leaderId: leader.id })).status, 409)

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

test('nabożeństwo: cofnięcie przywraca pieśń usuniętą i oznaczoną jako zaśpiewana', async () => {
  const { browser } = await admin()
  const one = { prefer: 'return=representation', accept: 'application/vnd.pgrst.object+json' }
  const add = async (table: string, row: object) => (await browser.call('POST', `/rest/v1/${table}`, row, one)).data
  const mark = Date.now()
  const collection = await add('collections', { name: `Cofanie ${mark}`, short_name: `C${mark}` })
  const song = await add('songs', { collection_id: collection.id, number: 1, title: 'Pieśń' })
  const service = await add('services', {
    date: '2027-01-03', start_time: '11:00', category_id: (await add('service_categories', { name: `Kategoria ${mark}` })).id,
    location_id: (await add('locations', { name: `Sala ${mark}` })).id,
  })
  const planned = await add('service_songs', { service_id: service.id, song_id: song.id, status: 'planned', song_order: 4 })
  const rows = async () => (await browser.call('GET', `/rest/v1/service_songs?service_id=eq.${service.id}`)).data
  const undo = async () => (await browser.call('POST', '/rest/v1/service_songs', planned, { prefer: 'resolution=merge-duplicates' })).status

  await browser.call('PATCH', `/rest/v1/service_songs?id=eq.${planned.id}`, { status: 'sung', song_order: 0 })
  assert.ok((await undo()) < 300)
  assert.deepEqual(await rows(), [planned])
  await browser.call('DELETE', `/rest/v1/service_songs?id=eq.${planned.id}`)
  assert.ok((await undo()) < 300)
  assert.deepEqual(await rows(), [planned])
})

test('wersy do szukania: jeden na część i język, krótkie, razem ze śpiewnikiem', async () => {
  const { browser } = await admin()
  const one = { prefer: 'return=representation', accept: 'application/vnd.pgrst.object+json' }
  const add = async (table: string, row: object) => (await browser.call('POST', `/rest/v1/${table}`, row, one)).data
  const mark = Date.now()
  const collection = await add('collections', { name: `Wersy ${mark}`, short_name: `W${mark}` })
  const song = await add('songs', { collection_id: collection.id, number: 1, title: 'Pieśń' })
  const save = async (rows: object[]) => (await browser.call('POST', '/rest/v1/song_lines', rows, { prefer: 'resolution=merge-duplicates' })).status
  const lines = async () => (await browser.call('GET', `/rest/v1/songs?id=eq.${song.id}&select=id,lines:song_lines(part,language,text)`)).data[0].lines
  const chorus = { song_id: song.id, part: 'chorus', language: 'no' }

  assert.deepEqual(await lines(), [])
  assert.ok(await save([{ ...chorus, text: 'Første' }]) < 300)
  assert.ok(await save([{ ...chorus, text: 'Andre' }]) < 300)
  assert.deepEqual(await lines(), [{ part: 'chorus', language: 'no', text: 'Andre' }])
  assert.ok(await save([{ song_id: song.id, part: 'chorus', language: 'en', text: 'English chorus' }]) < 300)
  assert.equal(await save([{ song_id: song.id, part: 'chorus', language: 'eng', text: 'Bad code' }]), 400)
  assert.equal(await save([{ song_id: song.id, part: 'chorus', language: 'PL', text: 'Uppercase' }]), 400)
  assert.equal(await save([{ ...chorus, text: 'x'.repeat(121) }]), 400)   // całego tekstu pieśni nie da się tu wkleić
  assert.equal(await save([{ ...chorus, text: '  ' }]), 400)
  await browser.call('DELETE', `/rest/v1/song_lines?song_id=eq.${song.id}&part=eq.chorus&language=eq.en`)
  await browser.call('DELETE', `/rest/v1/song_lines?song_id=eq.${song.id}&part=eq.chorus&language=eq.no`)
  assert.deepEqual(await lines(), [])
  assert.ok((await new Browser().call('GET', '/rest/v1/song_lines')).status >= 400)

  // „Nie trzeba" na ekranie Refreny: pieśń znika z listy do dopisania.
  assert.equal(song.needs_chorus, true)
  await browser.call('PATCH', `/rest/v1/songs?id=eq.${song.id}`, { needs_chorus: false })
  assert.equal((await browser.call('GET', `/rest/v1/songs?id=eq.${song.id}&select=needs_chorus`)).data[0].needs_chorus, false)
})

test('teksty pieśni: zapis, walidacja i RLS w song_lyrics', async () => {
  const { browser } = await admin()
  const one = { prefer: 'return=representation', accept: 'application/vnd.pgrst.object+json' }
  const add = async (table: string, row: object) => (await browser.call('POST', `/rest/v1/${table}`, row, one)).data
  const mark = Date.now()
  const collection = await add('collections', { name: `Teksty ${mark}`, short_name: `L${mark}` })
  const song = await add('songs', { collection_id: collection.id, number: 1, title: 'Pieśń testowa' })
  const save = async (rows: object[]) => (await browser.call('POST', '/rest/v1/song_lyrics', rows, { prefer: 'resolution=merge-duplicates' })).status
  const read = async () => (await browser.call('GET', `/rest/v1/song_lyrics?song_id=eq.${song.id}&select=language,body&order=language`)).data

  assert.deepEqual(await read(), [])
  assert.ok(await save([
    { song_id: song.id, language: 'pl', body: '1.\nRower stoi w sieni' },
    { song_id: song.id, language: 'no', body: '1.\nSykkelen står i gangen' },
  ]) < 300)
  assert.deepEqual(await read(), [
    { language: 'no', body: '1.\nSykkelen står i gangen' },
    { language: 'pl', body: '1.\nRower stoi w sieni' },
  ])
  assert.equal(await save([{ song_id: song.id, language: 'eng', body: 'Zły kod' }]), 400)
  assert.equal(await save([{ song_id: song.id, language: 'PL', body: 'Wielkie litery' }]), 400)
  assert.equal(await save([{ song_id: song.id, language: 'pl', body: '   \n  ' }]), 400)
  assert.ok((await new Browser().call('GET', '/rest/v1/song_lyrics')).status >= 400)

  await browser.call('DELETE', `/rest/v1/song_lyrics?song_id=eq.${song.id}`)
  assert.deepEqual(await read(), [])
})

test('teksty pieśni: szukanie słów w kolejności, najpierw dokładnie tak, jak je wpisano', async () => {
  const { browser } = await admin()
  const one = { prefer: 'return=representation', accept: 'application/vnd.pgrst.object+json' }
  const add = async (table: string, row: object) => (await browser.call('POST', `/rest/v1/${table}`, row, one)).data
  const mark = Date.now()
  const collection = await add('collections', { name: `Szukanie ${mark}`, short_name: `S${mark}` })
  const texts = ['Kvakk mocno śpi GĘŚLĄ,\nmój Łoś', 'Kvakk: gęślą mój łoś', 'Łoś gęślą kvakk', 'Kvakk raz dwa trzy cztery gęślą']
  const songs: string[] = []
  for (const [i, body] of texts.entries()) {
    const song = await add('songs', { collection_id: collection.id, number: i + 1, title: `Pieśń ${i}` })
    await browser.call('POST', '/rest/v1/song_lyrics', { song_id: song.id, language: 'pl', body })
    songs.push(song.id)
  }
  const find = async (p_query: string) => ((await browser.call('POST', '/rest/v1/rpc/search_lyrics', { p_query })).data as { song_id: string }[]).map(r => songs.indexOf(r.song_id))

  assert.deepEqual(await find('kvakk gesla'), [1, 0])
  assert.deepEqual(await find('KVAKK, gęś mój ło'), [0, 1], 'niedokończone słowa')
  assert.deepEqual(await find('kv'), [], 'za krótkie')
  assert.deepEqual(await find('kvakk.*'), [0, 1, 2, 3], 'znaki specjalne to nie wzorzec')
  assert.ok((await new Browser().call('POST', '/rest/v1/rpc/search_lyrics', { p_query: 'kvakk' })).status >= 400)
  for (const id of songs) await browser.call('DELETE', `/rest/v1/song_lyrics?song_id=eq.${id}`)
})

test('propozycje AI: działają od razu, a decyzja i cofnięcie zmieniają tagi', async () => {
  const { browser } = await admin()
  const one = { prefer: 'return=representation', accept: 'application/vnd.pgrst.object+json' }
  const add = async (table: string, row: object) => (await browser.call('POST', `/rest/v1/${table}`, row, one)).data.id as string
  const mark = Date.now()
  const collection = await add('collections', { name: `Zbiór ${mark}`, short_name: 'T' })
  const song = await add('songs', { collection_id: collection, number: 1, title: 'Pieśń' })
  const category = await add('tag_categories', { name: `Kategoria ${mark}` })
  const [fresh, old] = [await add('tags', { name: `Nowy ${mark}`, category_id: category }), await add('tags', { name: `Dawny ${mark}`, category_id: category })]
  await browser.post('/rest/v1/song_tags', { song_id: song, tag_id: old })

  const propose = async (tag: string, action: string) =>
    (await browser.post('/rest/v1/rpc/propose_tag_change', { p_song_id: song, p_tag_id: tag, p_action: action, p_reason: 'Powód' })).data
  const rows = async () => (await browser.call('GET', `/rest/v1/song_tags?song_id=eq.${song}&select=tag_id,source,pending_removal&order=source`)).data
  const ids = [await propose(fresh, 'add'), await propose(old, 'remove')]
  const waiting = [{ tag_id: fresh, source: 'ai', pending_removal: false }, { tag_id: old, source: 'confirmed', pending_removal: true }]
  assert.deepEqual(await rows(), waiting)
  assert.equal(await propose(fresh, 'add'), null)

  // Te same zapytania co w aplikacji: lista do przejrzenia i kolejka moderacji bez zmian od AI.
  const list = await browser.call('GET', `/rest/v1/songs?id=eq.${song}&tag_proposals.accepted=is.null&select=id,song_tags(tag_id,proposal_id,tag:tags(id,name)),tag_proposals!inner(id,action,reason,tag:tags(id,name))`)
  assert.equal(list.data[0].tag_proposals.length, 2)
  const queue = await browser.call('GET', `/rest/v1/song_tags?song_id=eq.${song}&or=(source.eq.user,pending_removal.eq.true)&proposal_id=is.null`)
  assert.deepEqual(queue.data, [])

  await browser.post('/rest/v1/rpc/decide_tag_proposals', { p_accept: ids, p_reject: [] })
  assert.deepEqual(await rows(), [{ tag_id: fresh, source: 'confirmed', pending_removal: false }])
  await browser.post('/rest/v1/rpc/reopen_tag_proposals', { p_ids: ids })
  assert.deepEqual(await rows(), waiting)
  await browser.post('/rest/v1/rpc/decide_tag_proposals', { p_accept: [], p_reject: ids })
  assert.deepEqual(await rows(), [{ tag_id: old, source: 'confirmed', pending_removal: false }])
  assert.equal(await propose(fresh, 'add'), null)   // odrzuconej nie proponuje drugi raz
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

test('prośba przez Telegram; kto ma konto, po prostu się loguje', async () => {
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
  await join(edwin, await createInvite(await createUser({ name: 'Edwin', leaderId: null })))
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

// ── Kalendarz zboru ──────────────────────────────────────────────

const sendCalendar = (meetings: object[], key = calendarKey(), events?: object[]) =>
  new Browser().call('POST', '/api/calendar', { meetings, events }, { authorization: `Bearer ${key}`, origin: '' })
/** Dzień względem dzisiejszego, liczony tak jak na serwerze: w Polsce. */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' })

test('kalendarz: bez klucza nic nie przyjmuje, a błędnej przesyłki nie zapisuje', async () => {
  const meeting = { key: 'k1', place: 'Ustroń', date: day(3), start: '11:00', title: 'Nabożeństwo' }
  assert.equal((await sendCalendar([meeting], 'zgadywanka')).status, 401)
  assert.equal((await new Browser().post('/api/calendar', { meetings: [meeting] })).status, 401)
  assert.equal((await sendCalendar([{ ...meeting, start: '25:00' }])).status, 400)
})

test('kalendarz: przesyłka podmienia propozycje, nie tworzy nabożeństw i pamięta przyjęte', async () => {
  await pool.query("INSERT INTO public.locations (name) VALUES ('Ustroń'), ('Wrocław') ON CONFLICT DO NOTHING")
  await pool.query("INSERT INTO public.service_categories (name) VALUES ('Ogólne'), ('Młodzieżowe') ON CONFLICT DO NOTHING")
  const services = async () => (await pool.query('SELECT count(*)::int AS n FROM public.services')).rows[0].n
  const before = await services()
  const youth = { key: 'k2', place: 'Ustroń', date: day(4), start: '19:50', title: 'Nabożeństwo młodzieżowe' }
  const first = await sendCalendar([
    { key: 'k1', place: 'Wrocław', date: day(3), start: '11:00', title: 'Nabożeństwo' }, youth,
    { key: 'k3', place: 'Oslo', date: day(3), start: '11:00', title: 'Nabożeństwo' },
    { key: 'k4', place: 'Ustroń', date: day(-3), start: '11:00', title: 'Nabożeństwo' },
    { key: 'k5', place: 'Ustroń', date: day(5), start: '08:00', title: 'Wynajem zboru' },
  ])
  assert.deepEqual(first.data, { suggested: 2, unknownPlaces: ['Oslo'] })
  assert.equal(await services(), before)

  const { browser } = await admin()
  const list = async () => (await browser.call('GET',
    '/rest/v1/service_suggestions?select=key,date,start_time,location:locations(name),category:service_categories(name)&order=date')).data
  assert.deepEqual((await list())[1], { key: 'k2', date: day(4), start_time: '19:45:00', location: { name: 'Ustroń' }, category: { name: 'Młodzieżowe' } })

  // Przyjęte nabożeństwo: zbór przesuwa je i zmienia tytuł, a wydarzenie nadal da się z nim połączyć.
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO public.services (location_id, category_id, date, start_time, calendar_key, calendar_start)
     SELECT l.id, c.id, $1::date, '19:45', 'k2', $1::date + time '19:45' FROM public.locations l, public.service_categories c
      WHERE l.name = 'Ustroń' AND c.name = 'Młodzieżowe' RETURNING id`, [day(4)])
  await sendCalendar([{ ...youth, date: day(40), start: '18:00', title: 'Wieczór przy ognisku' }])
  assert.deepEqual((await list()).map((s: any) => [s.key, s.date, s.start_time]), [['k2', day(40), '18:00:00']])

  await assert.rejects(pool.query('UPDATE public.services SET calendar_start = NULL WHERE id = $1', [id]))
  await pool.query('DELETE FROM public.services WHERE id = $1', [id])
  await sendCalendar([])
  assert.deepEqual(await list(), [])
})

test('kalendarz: wydarzenia zostają po swoim terminie, usunięte z kalendarza znikają, a nazwa nabożeństwa ma granice', async () => {
  await pool.query("INSERT INTO public.locations (name) VALUES ('Ustroń'), ('Wrocław') ON CONFLICT DO NOTHING")
  await pool.query("INSERT INTO public.events (key, name, starts_on, ends_on, location_ids) VALUES ('dawny', 'Obóz sprzed lat', '2020-07-01', '2020-07-05', '{}')")
  const camp = { key: 'e1', places: ['Ustroń', 'Oslo'], from: day(2), to: day(5), title: 'Obóz zimowy' }
  const visit = { key: 'e2', places: ['Wrocław'], from: day(-6), to: day(-5), title: 'Odwiedziny z Horten' }
  const hall = { key: 'e3', places: ['Ustroń'], from: day(2), to: day(3), title: 'Wynajem zboru' }
  const meetings = [
    { key: 'm1', place: 'Ustroń', date: day(3), start: '19:00', title: 'Nabożeństwo - Obóz zimowy' },
    { key: 'm2', place: 'Wrocław', date: day(-20), start: '19:00', title: 'Nabożeństwo' },
  ]
  assert.equal((await sendCalendar(meetings, undefined, [camp, visit, hall])).status, 200)

  const { browser } = await admin()
  const events = async () => (await browser.call('GET', '/rest/v1/events?select=key,name,ends_on,location_ids&order=ends_on')).data
  const { rows: [{ id: ustron }] } = await pool.query("SELECT id FROM public.locations WHERE name = 'Ustroń'")
  assert.deepEqual((await events()).map((e: any) => e.key), ['dawny', 'e2', 'e1'])
  assert.deepEqual((await events())[2], { key: 'e1', name: 'Obóz zimowy', ends_on: day(5), location_ids: [ustron] })
  assert.equal((await browser.call('GET', '/rest/v1/service_suggestions?select=title')).data[0].title, 'Nabożeństwo')

  // Przesyłka bez wydarzeń (starsza wersja nadawcy) niczego nie kasuje; pusta lista znaczy, że zbór je usunął.
  await sendCalendar(meetings)
  assert.equal((await events()).length, 3)
  await sendCalendar(meetings, undefined, [{ ...camp, to: day(6), title: 'Obóz zimowy BUK' }])
  assert.deepEqual((await events()).map((e: any) => [e.key, e.name]), [['dawny', 'Obóz sprzed lat'], ['e1', 'Obóz zimowy BUK']])

  const named = (title: string | null) => pool.query(
    `INSERT INTO public.services (location_id, category_id, date, start_time, title)
     SELECT $1, id, '2020-07-02', '19:00', $2 FROM public.service_categories LIMIT 1 RETURNING id`, [ustron, title])
  await pool.query("INSERT INTO public.service_categories (name) VALUES ('Ogólne') ON CONFLICT DO NOTHING")
  for (const title of ['', '  z odstępem', 'x'.repeat(121)]) await assert.rejects(named(title), /services_title_check/)
  const { rows: [{ id }] } = await named('Wieczór tematyczny')
  await pool.query('DELETE FROM public.services WHERE id = $1', [id])
  await sendCalendar([], undefined, [])
  await pool.query('DELETE FROM public.events')
})
