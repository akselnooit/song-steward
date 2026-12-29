import './env.ts'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/client'
import { Browser, signedIn } from './browser.ts'

// Program po drugiej stronie to oficjalny klient MCP, a nie nasza wyobrażona wersja standardu.
// Pieśni i nazwiska są wymyślone.

const { app } = await import('../server/app.ts')
const { hostOf, isPublicAddress, network, returnAddress, sameAddress } = await import('../server/clients.ts')
const { pool, sweep } = await import('../server/db.ts')
const { asMember } = await import('../server/songbook.ts')

const ORIGIN = 'http://localhost:3000'
const json = (response: Response) => response.json() as Promise<any>
const appFetch = async (url: string | URL | Request, init?: RequestInit) => app.request(url instanceof URL ? url.href : url, init)

/** Pamięć programu: rejestracja, klucze i to, co przeniosłaby przeglądarka. */
class Memory implements OAuthClientProvider {
  redirectUrl = 'http://localhost:8090/callback'
  clientMetadata = { client_name: 'Asystent testowy', redirect_uris: [this.redirectUrl], application_type: 'native' }
  clientMetadataUrl?: string
  info: any
  stored: any
  verifier = ''
  discovery: any
  asked = ''
  constructor(clientMetadataUrl?: string) { this.clientMetadataUrl = clientMetadataUrl }
  state = () => 'stan-programu'
  clientInformation = () => this.info
  saveClientInformation = (info: any) => { this.info = info }
  tokens = () => this.stored
  saveTokens = (tokens: any) => { this.stored = tokens }
  saveCodeVerifier = (verifier: string) => { this.verifier = verifier }
  codeVerifier = () => this.verifier
  saveDiscoveryState = (state: any) => { this.discovery = state }
  discoveryState = () => this.discovery
  redirectToAuthorization = (url: URL) => { this.asked = url.href }
}

const transportFor = (memory: Memory) => new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), { authProvider: memory, fetch: appFetch as typeof fetch })
const newClient = (mode: 'auto' | 'legacy' = 'auto') =>
  new Client({ name: 'test', version: '1' }, mode === 'auto' ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : {})

/** Prośba programu tak, jak trafia na ekran zgody. */
async function askedQuery(memory: Memory): Promise<string> {
  const response = await app.request(memory.asked)
  assert.equal(response.status, 302)
  const target = response.headers.get('location')!
  assert.ok(target.startsWith(`${ORIGIN}/#/connect?`), target)
  return target.slice(target.indexOf('?'))
}

/** Cała droga: program pyta, osoba się zgadza, program dostaje klucze i łączy się. */
async function connect(browser: Browser, { memory = new Memory(), mode = 'auto' as 'auto' | 'legacy' } = {}) {
  const transport = transportFor(memory)
  await assert.rejects(newClient(mode).connect(transport), UnauthorizedError)
  const query = await askedQuery(memory)
  const { data } = await browser.post('/api/connect', { query, allow: true })
  await transport.finishAuth(new URL(data.url).searchParams)
  const client = newClient(mode)
  await client.connect(transportFor(memory))
  const call = async (name: string, args: object = {}) => {
    const result = await client.callTool({ name, arguments: args as Record<string, unknown> })
    const text = (result.content as { text: string }[])[0].text
    return { refused: result.isError === true, text, data: result.isError ? null : JSON.parse(text) }
  }
  return { client, memory, query, back: new URL(data.url), call }
}

const token = (form: Record<string, string>) => app.request(`${ORIGIN}/oauth/token`, {
  method: 'POST', body: new URLSearchParams(form).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' },
})
const withKey = (key: string) => app.request(`${ORIGIN}/mcp`, {
  method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
})
const day = async (shift: number) => (await pool.query(`SELECT ((now() AT TIME ZONE 'Europe/Warsaw')::date + $1::int)::text AS d`, [shift])).rows[0].d as string

// ── Dane ─────────────────────────────────────────────────────────

const ids: Record<string, string> = {}
const insert = async (table: string, row: Record<string, unknown>) => {
  const keys = Object.keys(row)
  const { rows } = await pool.query(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, Object.values(row))
  return rows[0].id as string
}

const service = (date: string, leader: string | null, place = 'Rynek', time = '10:00') => insert('services', {
  date, start_time: time, location_id: ids[place], category_id: ids['Zwykłe'], worship_leader_id: leader && ids[leader], notes: 'tajna notatka',
})
const sing = (serviceId: string, songs: string[], status = 'sung') => Promise.all(songs.map((song, i) =>
  pool.query('INSERT INTO service_songs (service_id, song_id, status, song_order) VALUES ($1, $2, $3, $4)', [serviceId, ids[song], status, i])))

const wipe = async () => {
  for (const table of ['service_suggestions', 'events', 'services', 'songs', 'collections', 'tags', 'tag_categories', 'locations', 'service_categories', 'worship_leaders']) await pool.query(`DELETE FROM ${table}`)
}

before(async () => {
  await pool.query('DELETE FROM auth.users')
  await wipe()
  ids.XA = await insert('collections', { name: 'Zbiór A', short_name: 'XA' })
  ids.XB = await insert('collections', { name: 'Zbiór B', short_name: 'XB' })
  for (const [ref, title, key, minor] of [
    ['XA 1', 'Zielona łąka', 'G', false], ['XA 2', 'Cicha rzeka', 'E', true], ['XA 3', 'Wysoka góra', 'G', false], ['XB 1', 'Zielona łąka o świcie', 'D', false],
  ] as const) {
    const [collection, number] = ref.split(' ')
    ids[ref] = await insert('songs', { collection_id: ids[collection], number: Number(number), title, original_key: key, minor, author: 'Jan Zmyślony' })
  }
  await pool.query(`INSERT INTO song_lines (song_id, part, language, text) VALUES ($1, 'chorus', 'pl', 'Tajemny wers refrenu')`, [ids['XA 3']])
  ids.Nastrój = await insert('tag_categories', { name: 'Nastrój' })
  for (const [tag, songs] of [['Spokojna', ['XA 1', 'XA 2']], ['Żywa', ['XA 3']]] as const) {
    ids[tag] = await insert('tags', { name: tag, category_id: ids.Nastrój })
    for (const song of songs) await pool.query('INSERT INTO song_tags (song_id, tag_id) VALUES ($1, $2)', [ids[song], ids[tag]])
  }
  for (const place of ['Rynek', 'Zamek']) ids[place] = await insert('locations', { name: place })
  ids['Zwykłe'] = await insert('service_categories', { name: 'Zwykłe' })
  for (const leader of ['Anna Pierwsza', 'Bogdan Drugi']) ids[leader] = await insert('worship_leaders', { name: leader })
})
beforeEach(async () => {
  await pool.query('DELETE FROM auth.users')
  for (const table of ['services', 'service_suggestions', 'events']) await pool.query(`DELETE FROM ${table}`)
  await sing(await service('2026-01-04', 'Anna Pierwsza'), ['XA 1', 'XA 2'])
  await sing(await service('2026-01-11', 'Bogdan Drugi'), ['XA 1', 'XA 3'])
  await sing(await service('2026-02-01', 'Bogdan Drugi', 'Zamek'), ['XA 3'])
  await sing(await service('2026-02-08', null), ['XA 2'])
})
after(async () => {
  await wipe()
  await pool.end()
})

// ── Logowanie ────────────────────────────────────────────────────

test('bez klucza nie ma nic, a odpowiedź mówi programowi, gdzie się zalogować', async () => {
  for (const response of [await app.request(`${ORIGIN}/mcp`, { method: 'POST' }), await withKey('zgadywanka')]) {
    assert.equal(response.status, 401)
    assert.match(response.headers.get('www-authenticate')!, /resource_metadata="http:\/\/localhost:3000\/\.well-known\/oauth-protected-resource\/mcp"/)
  }
  const resource = await json(await app.request(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`))
  assert.deepEqual([resource.resource, resource.authorization_servers], [`${ORIGIN}/mcp`, [ORIGIN]])
  const server = await json(await app.request(`${ORIGIN}/.well-known/oauth-authorization-server`))
  assert.deepEqual([server.issuer, server.code_challenge_methods_supported, server.client_id_metadata_document_supported], [ORIGIN, ['S256'], true])
  // Sesja z przeglądarki nie otwiera MCP, a klucz MCP nie otwiera aplikacji.
  const { browser } = await signedIn('Anna')
  assert.equal((await browser.call('POST', '/mcp', {})).status, 401)
  const { memory } = await connect(browser)
  assert.equal((await new Browser().call('GET', '/rest/v1/songs', undefined, { authorization: `Bearer ${memory.stored.access_token}` })).status, 401)
  assert.equal((await new Browser().call('GET', '/api/connections', undefined, { authorization: `Bearer ${memory.stored.access_token}` })).status, 401)
})

test('oficjalny klient: rejestracja, zgoda i narzędzia w obecnej i starszej wersji MCP', async () => {
  const { browser } = await signedIn('Anna', ids['Anna Pierwsza'])
  for (const mode of ['auto', 'legacy'] as const) {
    const { client, back, call, query } = await connect(browser, { mode })
    assert.equal(client.getProtocolEra(), mode === 'auto' ? 'modern' : 'legacy')
    assert.deepEqual([back.searchParams.get('state'), back.searchParams.get('iss')], ['stan-programu', ORIGIN])
    assert.deepEqual((await browser.post('/api/connect/check', { query })).data, { name: 'Asystent testowy', host: 'localhost' })
    const { tools } = await client.listTools()
    assert.deepEqual(tools.filter(t => !t.annotations?.readOnlyHint).map(t => t.name), ['plan_song', 'create_service'])
    assert.deepEqual((await call('get_overview')).data.you, { name: 'Anna', leader: 'Anna Pierwsza' })
    await client.close()
  }
})

test('zgoda wymaga zalogowania, a odmowa nie daje kodu', async () => {
  const memory = new Memory()
  await assert.rejects(newClient().connect(transportFor(memory)), UnauthorizedError)
  const query = await askedQuery(memory)
  for (const path of ['/api/connect/check', '/api/connect']) {
    assert.equal((await new Browser().post(path, { query, allow: true })).status, 401)
  }
  const { browser } = await signedIn('Anna')
  assert.equal((await browser.call('POST', '/api/connect', { query, allow: true }, { origin: 'https://zla-strona.test' })).status, 403)
  const { data } = await browser.post('/api/connect', { query, allow: false })
  const back = new URL(data.url)
  assert.deepEqual([back.searchParams.get('error'), back.searchParams.get('code')], ['access_denied', null])
})

test('podrobiona prośba nie odsyła nikogo na obcy adres', async () => {
  const { browser } = await signedIn('Anna')
  const memory = new Memory()
  await assert.rejects(newClient().connect(transportFor(memory)), UnauthorizedError)
  const good = new URLSearchParams(await askedQuery(memory))
  const id = good.get('client_id')!
  for (const [field, value] of [
    ['redirect_uri', 'https://zla-strona.test/callback'], ['client_id', `${id.slice(0, -2)}xx`], ['client_id', 'nieznany'],
    ['code_challenge_method', 'plain'], ['code_challenge', ''], ['response_type', 'token'], ['resource', 'https://inny.test/mcp'],
  ]) {
    const query = new URLSearchParams(good)
    query.set(field, value)
    const answer = await browser.post('/api/connect', { query: `?${query}`, allow: true })
    assert.equal(answer.status, 400, field)
    assert.equal(answer.data.url, undefined)
  }
  for (const redirect_uris of [['http://zla-strona.test/x'], ['javascript:alert(1)'], [], 'tekst']) {
    assert.equal((await app.request(`${ORIGIN}/oauth/register`, { method: 'POST', body: JSON.stringify({ redirect_uris }) })).status, 400)
  }
})

test('kod działa raz, tylko z właściwym dowodem i dla tego samego programu', async () => {
  const { browser } = await signedIn('Anna')
  const verifier = 'v'.repeat(50)
  const register = await json(await app.request(`${ORIGIN}/oauth/register`, { method: 'POST', body: JSON.stringify({ client_name: 'Prog\u202Eram', redirect_uris: ['cursor://powrot'] }) }))
  assert.equal(register.client_name, 'Prog ram')
  const code = async () => {
    const query = new URLSearchParams({
      response_type: 'code', client_id: register.client_id, redirect_uri: 'cursor://powrot', code_challenge_method: 'S256',
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    })
    return new URL((await browser.post('/api/connect', { query: `?${query}`, allow: true })).data.url).searchParams.get('code')!
  }
  const form = async () => ({ grant_type: 'authorization_code', code: await code(), client_id: register.client_id, redirect_uri: 'cursor://powrot', code_verifier: verifier })
  for (const wrong of [{ code_verifier: 'x'.repeat(50) }, { client_id: 'inny' }, { redirect_uri: 'cursor://inny' }, { code: 'zmyslony' }]) {
    const response = await token({ ...await form(), ...wrong })
    assert.deepEqual([response.status, (await json(response)).error], [400, 'invalid_grant'])
  }
  const good = await form()
  const keys = await json(await token(good))
  assert.equal((await withKey(keys.access_token)).status, 200)
  // Drugi raz ten sam kod: ktoś go podejrzał, więc wydane już klucze też przestają działać.
  assert.equal((await token(good)).status, 400)
  assert.equal((await withKey(keys.access_token)).status, 401)
  assert.equal((await browser.call('GET', '/api/connections')).data.connections[0].endedBy, 'misuse')
})

test('odświeżanie: nowa para, minuta na ponowienie, później użycie starego klucza odcina dostęp', async () => {
  const { browser } = await signedIn('Anna')
  const { memory } = await connect(browser)
  const refresh = async (refresh_token: string, client_id = memory.info.client_id) => {
    const response = await token({ grant_type: 'refresh_token', refresh_token, client_id })
    return { status: response.status, keys: await json(response) }
  }
  const first = memory.stored
  assert.equal((await refresh(first.refresh_token, 'inny')).status, 400)
  assert.equal((await refresh(first.access_token)).status, 400)
  const second = await refresh(first.refresh_token)
  assert.equal(second.status, 200)
  assert.equal((await refresh(first.refresh_token)).status, 200)
  assert.equal((await withKey(second.keys.refresh_token)).status, 401)
  assert.equal((await withKey(second.keys.access_token)).status, 200)
  await pool.query(`UPDATE auth.connection_keys SET used_at = used_at - interval '2 minutes'`)
  assert.equal((await refresh(first.refresh_token)).status, 400)
  assert.equal((await withKey(second.keys.access_token)).status, 401)
  assert.equal((await refresh(second.keys.refresh_token)).status, 400)
})

test('program z dokumentem: opis jest sprawdzany, a port na urządzeniu może być inny', async t => {
  const id = 'https://asystent.test/oauth/opis.json'
  let answer = JSON.stringify({ client_id: id, client_name: 'Asystent z dokumentem', redirect_uris: ['http://localhost/callback'] })
  const read = t.mock.method(network, 'read', async () => ({ text: answer, cacheControl: 'max-age=0' }))
  const { browser } = await signedIn('Anna')
  const memory = new Memory(id)
  memory.redirectUrl = 'http://localhost:51234/callback'
  await connect(browser, { memory })
  assert.equal(memory.info.client_id, id)
  const [connection] = (await browser.call('GET', '/api/connections')).data.connections
  assert.deepEqual([connection.name, connection.host], ['Asystent z dokumentem', 'localhost'])

  const query = await askedQuery(memory)
  const calls = read.mock.callCount()
  assert.equal((await new Browser().post('/api/connect/check', { query })).status, 401)
  assert.equal(read.mock.callCount(), calls, 'obcy nie każe serwerowi niczego pobierać')
  for (answer of [answer.replace(id, 'https://inny.test/opis.json'), answer.replace('http://localhost/callback', 'https://inny.test/x'), 'nie json']) {
    assert.equal((await browser.post('/api/connect/check', { query })).status, 400)
  }
})

test('adresy: serwer łączy się tylko z internetem, a przeglądarka wraca tylko w bezpieczne miejsce', () => {
  for (const address of ['10.0.0.1', '100.100.1.1', '127.0.0.1', '169.254.169.254', '172.20.0.2', '192.168.1.1', '0.0.0.0', '255.255.255.255', '::1', '::', 'fd7a:115c::1', 'fe80::1', '::ffff:10.0.0.1', '2002:a00:1::', 'x']) {
    assert.equal(isPublicAddress(address), false, address)
  }
  for (const address of ['8.8.8.8', '160.79.104.10', '2607:6bc0::10']) assert.equal(isPublicAddress(address), true, address)
  for (const uri of ['http://zla.test/x', 'javascript://x/%0aalert(1)', 'data:text/html,x', 'https://a:b@c.test/', 'https://a.test/#x', '/x']) assert.equal(returnAddress(uri), null, uri)
  assert.deepEqual(['https://a.test:8443/x', 'http://127.0.0.1:99/x', 'cursor://a/b'].map(hostOf), ['a.test:8443', 'localhost', 'cursor://'])
  assert.ok(sameAddress('http://127.0.0.1/x', 'http://127.0.0.1:5000/x'))
  for (const [a, b] of [['https://a.test/x', 'https://a.test:444/x'], ['https://a.test/x', 'https://a.test/x/'], ['http://localhost/x', 'http://127.0.0.1/x'], ['http://localhost/x', 'http://localhost/y']]) {
    assert.equal(sameAddress(a, b), false, b)
  }
})

// ── Dostępy i dziennik ───────────────────────────────────────────

test('dziennik: każde wywołanie z pytaniem i wynikiem, także odmowa; swoje widzi każdy, wszystkie administrator', async () => {
  const anna = await signedIn('Anna')
  const bogdan = await signedIn('Bogdan')
  const { browser: boss } = await signedIn('Szef', null, true)
  const { call } = await connect(anna.browser)
  await call('search_songs', { tags: ['Spokojna'], sort: 'number' })
  assert.equal((await call('get_song', { song: 'Nie ma takiej' })).refused, true)

  const log = async (browser: Browser, query = '') => (await browser.call('GET', `/api/connections/log${query}`)).data.entries
  const mine = await log(anna.browser)
  assert.deepEqual(mine.map((e: any) => [e.tool, e.ok, e.userName, e.clientName]),
    [['get_song', false, 'Anna', 'Asystent testowy'], ['search_songs', true, 'Anna', 'Asystent testowy']])
  assert.deepEqual(mine[1].input, { tags: ['Spokojna'], sort: 'number', limit: 50, offset: 0 })
  assert.equal(mine[1].summary, 'Pieśni 2 z 2: XA 1, XA 2')
  assert.equal(mine[1].title, 'Szukanie i ranking pieśni')
  assert.match(mine[0].summary, /Nie ma pieśni/)

  const [{ id }] = (await anna.browser.call('GET', '/api/connections')).data.connections
  for (const query of ['', '?everyone=true', `?connection=${id}`]) assert.deepEqual(await log(bogdan.browser, query), [], query)
  assert.deepEqual((await bogdan.browser.call('GET', '/api/connections?everyone=true')).data.connections, [])
  assert.deepEqual(await log(boss), [])
  assert.equal((await log(boss, '?everyone=true')).length, 2)
  assert.equal((await log(boss, `?connection=${id}`)).length, 2)
  assert.equal((await boss.call('GET', '/api/connections?everyone=true')).data.connections[0].userName, 'Anna')
  assert.equal((await new Browser().call('GET', '/api/connections/log')).status, 401)
})

test('gdy wpisu do dziennika nie da się zapisać, narzędzie w ogóle nie rusza', async t => {
  const { browser } = await signedIn('Anna')
  const { call } = await connect(browser)
  await service(await day(3), null)
  const query = pool.query.bind(pool)
  t.mock.method(pool, 'query', (sql: string, values?: unknown[]) =>
    /INSERT INTO auth.connection_log/.test(sql) ? Promise.reject(new Error('pełny dysk')) : query(sql, values as unknown[]))
  assert.equal((await call('plan_song', { song: 'XA 1' })).refused, true)
  t.mock.restoreAll()
  assert.equal((await pool.query(`SELECT 1 FROM service_songs WHERE status = 'planned'`)).rowCount, 0)
})

test('odcięcie: jeden dostęp, wszystkie naraz, blokada konta; historia zostaje', async () => {
  const anna = await signedIn('Anna')
  const bogdan = await signedIn('Bogdan')
  const { browser: boss } = await signedIn('Szef', null, true)
  const works = async (c: { memory: Memory }) => (await withKey(c.memory.stored.access_token)).status === 200
  const list = async () => (await anna.browser.call('GET', '/api/connections')).data.connections
  const [first, second, third, other] = [await connect(anna.browser), await connect(anna.browser), await connect(anna.browser), await connect(bogdan.browser)]
  await first.call('get_overview')

  const target = (await list()).find((c: any) => c.calls === 1).id
  await bogdan.browser.call('DELETE', `/api/connections/${target}`)
  assert.equal(await works(first), true, 'cudzego dostępu zwykła osoba nie odetnie')
  await anna.browser.call('DELETE', `/api/connections/${target}`)
  assert.deepEqual([await works(first), await works(second)], [false, true])
  assert.equal((await token({ grant_type: 'refresh_token', refresh_token: first.memory.stored.refresh_token, client_id: first.memory.info.client_id })).status, 400)
  assert.deepEqual((await list()).filter((c: any) => c.endedAt).map((c: any) => [c.id, c.endedBy, c.calls]), [[target, 'user', 1]])

  await anna.browser.call('DELETE', '/api/connections')
  assert.deepEqual([await works(second), await works(third), await works(other)], [false, false, true])

  const [{ id }] = (await bogdan.browser.call('GET', '/api/connections')).data.connections
  await boss.call('DELETE', `/api/connections/${id}`)
  assert.equal(await works(other), false)
  assert.equal((await bogdan.browser.call('GET', '/api/connections')).data.connections[0].endedBy, 'admin')

  for (const path of ['block', 'logout']) {
    const again = await connect(bogdan.browser)
    await boss.post(`/api/users/${bogdan.id}/${path}`, { blocked: true })
    assert.equal(await works(again), false, path)
    await boss.post(`/api/users/${bogdan.id}/block`, { blocked: false })
    assert.equal(await works(again), false, `${path}: odblokowanie nie przywraca dostępu`)
    bogdan.browser = (await signedIn('Bogdan')).browser
    bogdan.id = (await bogdan.browser.me()).id
  }
})

test('sprzątanie: dostęp bez ważnych kluczy kończy się sam, a stara historia znika po roku', async () => {
  const { browser } = await signedIn('Anna')
  const { call } = await connect(browser)
  await call('get_overview')
  await sweep()
  assert.equal((await browser.call('GET', '/api/connections')).data.connections[0].endedAt, null)
  await pool.query(`UPDATE auth.connection_keys SET expires_at = now() - interval '1 day'`)
  await sweep()
  assert.equal((await browser.call('GET', '/api/connections')).data.connections[0].endedBy, 'expired')
  await pool.query(`UPDATE auth.connections SET ended_at = now() - interval '2 years'`)
  await sweep()
  assert.equal((await pool.query('SELECT 1 FROM auth.connection_log')).rowCount, 0)
})

// ── Narzędzia ────────────────────────────────────────────────────

test('pieśni: kto co podaje, ile razy i czego nie podaję ja', async () => {
  const { browser } = await signedIn('Anna', ids['Anna Pierwsza'])
  const { call } = await connect(browser)
  const songs = async (args: object) => (await call('search_songs', args)).data.songs.map((s: any) => [s.song, s.times_sung])
  assert.deepEqual(await songs({ leader: 'Bogdan', not_led_by: 'ja' }), [['XA 3', 2]])
  assert.deepEqual(await songs({ leader: 'ja', not_led_by: 'drugi' }), [['XA 2', 1]])
  assert.deepEqual(await songs({ leader: 'brak', min_times: 1 }), [['XA 2', 1]])
  assert.deepEqual(await songs({ max_times: 0 }), [['XB 1', 0]])
  assert.deepEqual(await songs({ from: '2026-02-01', min_times: 1, sort: 'number' }), [['XA 2', 1], ['XA 3', 1]])
  assert.deepEqual(await songs({ not_sung_since: '2026-02-01', sort: 'longest_ago' }), [['XB 1', 0], ['XA 1', 2]])
  assert.deepEqual(await songs({ key: 'G-dur', tags: ['żywa'] }), [['XA 3', 2]])
  assert.deepEqual(await songs({ key: 'E-moll', without_tags: ['Żywa'] }), [['XA 2', 2]])
  assert.deepEqual(await songs({ place: 'zamek', min_times: 1 }), [['XA 3', 1]])
  assert.deepEqual(await songs({ text: 'zielona' }), [['XA 1', 2], ['XB 1', 0]])

  const byChorus = await call('search_songs', { text: 'tajemny wers' })
  assert.equal(byChorus.data.songs[0].song, 'XA 3')
  assert.ok(!byChorus.text.includes('Tajemny wers'), 'wers służy tylko do szukania')
  const paged = (await call('search_songs', { sort: 'number', limit: 1, offset: 1 })).data
  assert.deepEqual([paged.total, paged.songs.length, paged.songs[0].song], [4, 1, 'XA 2'])
  assert.deepEqual(paged.songs[0].tags, ['Spokojna'])

  for (const [args, message] of [
    [{ leader: 'Zenon' }, /Zenon.*Anna Pierwsza.*Bogdan Drugi/], [{ tags: ['nieznany'] }, /Tag „nieznany” nie istnieje/], [{ key: 'xyz' }, /tonacji/],
  ] as const) {
    const { refused, text } = await call('search_songs', args)
    assert.equal(refused, true)
    assert.match(text, message)
  }
})

test('statystyki, surowe dane i nabożeństwa zgadzają się z historią i nie zdradzają notatek', async () => {
  const { browser } = await signedIn('Edwin')
  const { call } = await connect(browser)
  const [all] = (await call('get_statistics')).data.rows
  assert.deepEqual([all.songs_sung, all.different_songs, all.services, all.songs_per_service], [6, 3, 4, 1.5])
  const rows = async (args: object, ...fields: string[]) => (await call('get_statistics', args)).data.rows.map((r: any) => fields.map(f => r[f]))
  assert.deepEqual(await rows({ group_by: ['leader'] }, 'leader', 'songs_sung', 'services'), [['Bogdan Drugi', 3, 2], ['Anna Pierwsza', 2, 1], ['bez prowadzącego', 1, 1]])
  assert.deepEqual(await rows({ group_by: ['month', 'place'] }, 'month', 'place', 'songs_sung'), [['2026-01', 'Rynek', 4], ['2026-02', 'Rynek', 1], ['2026-02', 'Zamek', 1]])
  assert.deepEqual(await rows({ group_by: ['tag'] }, 'tag', 'songs_sung'), [['Spokojna', 4], ['Żywa', 2]])
  assert.deepEqual(await rows({ group_by: ['position', 'song'], leader: 'Bogdan' }, 'position', 'song', 'songs_sung'),
    [[1, 'XA 1 Zielona łąka', 1], [1, 'XA 3 Wysoka góra', 1], [2, 'XA 3 Wysoka góra', 1]])
  for (const group of ['service_type', 'year', 'quarter', 'week', 'weekday', 'service', 'collection', 'author', 'key', 'tag_category']) {
    assert.ok((await rows({ group_by: [group] }, group))[0][0], group)
  }

  const raw = (await call('export_songs_sung', { with_tags: true })).data
  assert.equal(raw.total, 6)
  assert.deepEqual(raw.rows[0], ['2026-01-04', '10:00', 'Rynek', 'Zwykłe', null, null, 'Anna Pierwsza', 'sung', 1, 'XA 1', 'Zielona łąka', 'Jan Zmyślony', 'G-dur', ['Spokojna']])
  assert.equal(raw.columns.length, raw.rows[0].length)

  const services = await call('list_services', { to: '2026-01-31' })
  assert.deepEqual(services.data.services.map((s: any) => [s.date, s.leader, s.songs.length]), [['2026-01-11', 'Bogdan Drugi', 2], ['2026-01-04', 'Anna Pierwsza', 2]])
  assert.ok(!services.text.includes('notatka'))
  const song = (await call('get_song', { song: 'Zielona łąka' })).data
  assert.deepEqual([song.song, song.times_sung, song.history[0].leader], ['XA 1', 2, 'Bogdan Drugi'])
})

test('plan: najbliższe nabożeństwo, bez powtórek, a przy wątpliwości pytanie zamiast zapisu', async () => {
  const { browser } = await signedIn('Anna', ids['Anna Pierwsza'])
  const { call } = await connect(browser)
  const planned = async () => (await pool.query(`SELECT c.short_name || ' ' || s.number AS song, v.date::text, ss.song_order AS place FROM service_songs ss
    JOIN services v ON v.id = ss.service_id JOIN songs s ON s.id = ss.song_id JOIN collections c ON c.id = s.collection_id WHERE ss.status = 'planned' ORDER BY v.date, ss.song_order`)).rows
    .map(r => [r.song, r.date, r.place])

  const none = await call('plan_song', { song: 'XA 1' })
  assert.equal(none.refused, true)
  assert.match(none.text, /create_service/)

  const [soon, later] = [await day(2), await day(9)]
  const created = (await call('create_service', { date: soon, time: '18:30', place: 'rynek', service_type: 'zwykłe' })).data
  assert.deepEqual([created.created, created.service.leader, created.service.time], [true, 'Anna Pierwsza', '18:30'])
  assert.equal((await call('create_service', { date: soon, time: '18:30', place: 'rynek', service_type: 'zwykłe' })).data.created, false)
  for (const wrong of [{ date: '2020-01-01' }, { time: '18:31' }, { date: '2027-02-31' }, { place: 'Nigdzie' }]) {
    assert.equal((await call('create_service', { date: soon, time: '19:00', place: 'rynek', service_type: 'zwykłe', ...wrong })).refused, true)
  }

  const first = (await call('plan_song', { song: 'xa 1' })).data
  assert.deepEqual([first.added, first.song, first.service.date], [true, 'XA 1 Zielona łąka', soon])
  assert.equal((await call('plan_song', { song: 'Cicha rzeka' })).data.added, true)
  assert.deepEqual([(await call('plan_song', { song: 'XA 1' })).data.added, (await call('plan_song', { song: 'zielona' })).refused], [false, true])
  assert.deepEqual(await planned(), [['XA 1', soon, 0], ['XA 2', soon, 1]])

  // Jutro śpiewa ktoś inny, a za dwa dni ja: nie wiadomo, o które chodzi.
  const tomorrow = await service(await day(1), 'Bogdan Drugi')
  const unclear = await call('plan_song', { song: 'XA 3' })
  assert.equal(unclear.refused, true)
  assert.ok(unclear.text.includes(tomorrow) && unclear.text.includes(created.service.id))
  assert.equal((await call('plan_song', { song: 'XA 3', service_id: tomorrow })).data.service.leader, 'Bogdan Drugi')
  assert.equal((await call('plan_song', { song: 'XA 3', date: soon })).data.service.date, soon)
  assert.equal((await call('plan_song', { song: 'XA 3', date: later })).refused, true)
  const past = (await pool.query(`SELECT id FROM services WHERE date = '2026-01-04'`)).rows[0].id
  assert.equal((await call('plan_song', { song: 'XA 3', service_id: past })).refused, true, 'minionych nabożeństw nie rusza')
  assert.equal((await planned()).length, 4)
})

/** Spotkanie z kalendarza zboru, jeszcze niezałożone jako nabożeństwo. */
const offer = (key: string, date: string, place: string, title: string, time = '19:00', type: string | null = 'Zwykłe') => pool.query(
  'INSERT INTO service_suggestions (key, date, start_time, location_id, category_id, title) VALUES ($1, $2, $3, $4, $5, $6)',
  [key, date, time, ids[place], type && ids[type], title])

test('plan z kalendarza: najbliższe we własnym zborze powstaje samo, raz i z nazwą', async () => {
  const { browser } = await signedIn('Anna', ids['Anna Pierwsza'])
  const { call } = await connect(browser)
  const [soon, later] = [await day(2), await day(5)]
  await service(await day(-7), 'Anna Pierwsza', 'Zamek')
  await offer('rynek-1', soon, 'Rynek', 'Spotkanie na Rynku')
  await offer('zamek-1', soon, 'Zamek', 'Wieczór na Zamku')
  await offer('zamek-2', later, 'Zamek', 'Bez rodzaju', '10:00', null)

  const offers = async () => (await call('list_services', { from: soon })).data.not_created_yet.map((o: any) => [o.calendar_key, o.place, o.name])
  assert.deepEqual(await offers(), [['rynek-1', 'Rynek', 'Spotkanie na Rynku'], ['zamek-1', 'Zamek', 'Wieczór na Zamku'], ['zamek-2', 'Zamek', 'Bez rodzaju']])

  // Trzy pieśni naraz, tak jak robią to asystenci: jedno nabożeństwo, trzy miejsca na liście.
  const added = await Promise.all(['XA 1', 'XA 2', 'XA 3'].map(song => call('plan_song', { song })))
  assert.deepEqual(added.map(a => a.data.added), [true, true, true])
  assert.equal(added.filter(a => a.data.service_created_from_calendar).length, 1)
  const { rows } = await pool.query(`SELECT v.title, v.calendar_key, v.calendar_start::text AS start, l.name AS leader, (SELECT array_agg(song_order ORDER BY song_order) FROM service_songs WHERE service_id = v.id) AS places
    FROM services v JOIN worship_leaders l ON l.id = v.worship_leader_id WHERE v.date = $1`, [soon])
  assert.deepEqual(rows, [{ title: 'Wieczór na Zamku', calendar_key: 'zamek-1', start: `${soon} 19:00:00`, leader: 'Anna Pierwsza', places: [0, 1, 2] }])
  assert.deepEqual((await offers()).map((o: string[]) => o[0]), ['rynek-1', 'zamek-2'])

  const unknownType = await call('plan_song', { song: 'XA 1', date: later })
  assert.equal(unknownType.refused, true)
  assert.match(unknownType.text, /create_service/)
  // Założone ręcznie, ale godzinę obok wpisu z kalendarza: to samo spotkanie, więc dostaje jego nazwę.
  const byHand = (await call('create_service', { date: later, time: '10:30', place: 'Zamek', service_type: 'Zwykłe', leader: 'brak' })).data.service
  assert.deepEqual([byHand.name, byHand.leader], ['Bez rodzaju', null])
  assert.equal((await call('plan_song', { song: 'XB 1', calendar_key: 'rynek-1' })).data.service.place, 'Rynek')
})

test('plan z kalendarza: bez znanego zboru pyta, zamiast wybrać za człowieka', async () => {
  const { browser } = await signedIn('Edwin')
  const { call } = await connect(browser)
  const soon = await day(1)
  await offer('a', soon, 'Rynek', 'Pierwsze')
  await offer('b', soon, 'Zamek', 'Drugie')
  const unclear = await call('plan_song', { song: 'XA 1' })
  assert.equal(unclear.refused, true)
  assert.match(unclear.text, /calendar_key a.*calendar_key b/)
  assert.equal((await pool.query('SELECT 1 FROM services WHERE date = $1', [soon])).rowCount, 0)
  assert.equal((await call('plan_song', { song: 'XA 1', place: 'zamek' })).data.service.name, 'Drugie')
  // Najbliższe we własnym zborze prowadzi ktoś inny i nie ma późniejszego własnego: to o nie chodzi.
  const { browser: anna } = await signedIn('Anna', ids['Anna Pierwsza'])
  await service(await day(-3), 'Anna Pierwsza', 'Rynek', '08:00')
  await service(soon, 'Bogdan Drugi', 'Rynek', '19:00')
  assert.equal((await (await connect(anna)).call('plan_song', { song: 'XA 2' })).data.service.leader, 'Bogdan Drugi')
})

test('wydarzenia: obóz jako filtr i podział statystyk, z dwóch naraz krótszy', async () => {
  await pool.query(`INSERT INTO events (key, name, starts_on, ends_on, location_ids) VALUES
    ('oboz', 'Obóz próbny', '2026-01-10', '2026-01-12', $1), ('dlugi', 'Długi wyjazd', '2026-01-03', '2026-01-12', $1)`, [[ids.Rynek]])
  const { browser } = await signedIn('Edwin')
  const { call } = await connect(browser)
  const rows = (await call('get_statistics', { group_by: ['event'] })).data.rows.map((r: any) => [r.event, r.songs_sung])
  assert.deepEqual(rows, [['Długi wyjazd (2026-01-03)', 2], ['Obóz próbny (2026-01-10)', 2], ['poza wydarzeniami', 2]])
  assert.deepEqual((await call('search_songs', { event: 'obóz', min_times: 1, sort: 'number' })).data.songs.map((s: any) => s.song), ['XA 1', 'XA 3'])
  assert.equal((await call('list_services', { event: 'Obóz próbny' })).data.services[0].event, 'Obóz próbny (2026-01-10)')
  assert.deepEqual((await call('get_overview')).data.events[0], { name: 'Obóz próbny (2026-01-10)', first_day: '2026-01-10', last_day: '2026-01-12', places: ['Rynek'] })
})

test('narzędzie do czytania nie zapisze niczego, a żadne nie zobaczy schematu auth', async () => {
  await assert.rejects(asMember('READ ONLY', db => db.query('DELETE FROM service_songs')), /read-only/)
  for (const mode of ['READ ONLY', 'READ WRITE'] as const) {
    await assert.rejects(asMember(mode, db => db.query('SELECT * FROM auth.users')), /permission denied/)
  }
})
