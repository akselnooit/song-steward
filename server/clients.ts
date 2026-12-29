import crypto from 'node:crypto'
import dns from 'node:dns'
import https from 'node:https'
import net from 'node:net'
import { z } from 'zod'
import { config } from './config.ts'
import { Refusal } from './errors.ts'

// Programy, które chcą się połączyć przez MCP. Nikt ich tu wcześniej nie wpisuje, więc każdy
// przedstawia się sam na jeden z dwóch sposobów ze standardu:
//   1. adresem dokumentu z opisem (Client ID Metadata Document, obecny standard),
//   2. rejestracją (Dynamic Client Registration, dla starszych programów).
// Opis podaje sam program, dlatego o zaufaniu decyduje człowiek na ekranie zgody.

export interface Client { id: string; name: string; redirectUris: string[] }

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]']
const UNSAFE = ['javascript:', 'data:', 'vbscript:', 'blob:', 'file:', 'filesystem:', 'about:', 'view-source:', 'ws:', 'wss:', 'ftp:']

/** Adres, na który wolno odesłać przeglądarkę: https, program na tym urządzeniu albo własny schemat, np. `cursor://`. */
export function returnAddress(uri: string): URL | null {
  if (!URL.canParse(uri) || uri.includes('#')) return null
  const url = new URL(uri)
  if (url.username || url.password || UNSAFE.includes(url.protocol)) return null
  return url.protocol === 'http:' && !LOOPBACK.includes(url.hostname) ? null : url
}

/** Adres musi się zgadzać co do znaku. Wyjątek to port na tym urządzeniu: przydziela go system (RFC 8252). */
export function sameAddress(registered: string, given: string): boolean {
  const [a, b] = [returnAddress(registered), returnAddress(given)]
  if (!a || !b) return false
  if (a.protocol !== 'http:' || b.protocol !== 'http:') return registered === given
  a.port = b.port = ''
  return a.href === b.href
}

/** Dokąd wróci przeglądarka, do pokazania człowiekowi. `localhost` = program na tym urządzeniu. */
export function hostOf(uri: string): string {
  const url = new URL(uri)
  return url.protocol === 'https:' ? url.host : url.protocol === 'http:' ? 'localhost' : `${url.protocol}//`
}

/** Bez znaków sterujących i odwracających kierunek pisma, którymi da się udawać inną nazwę. */
const cleanName = (name: string) => name.replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, 60)

const described = z.object({
  client_name: z.string().max(500).optional(),
  redirect_uris: z.array(z.string().max(1000)).min(1).max(50),
})

function toClient(id: string, { client_name, redirect_uris }: z.infer<typeof described>): Client {
  const redirectUris = redirect_uris.filter(returnAddress)
  if (!redirectUris.length) throw new Refusal(400, 'Ten program nie podał bezpiecznego adresu powrotu.')
  return { id, name: cleanName(client_name ?? '') || hostOf(redirectUris[0]), redirectUris }
}

// ── Rejestracja ──────────────────────────────────────────────────
// Identyfikator zawiera cały opis i nasz podpis, więc rejestracja niczego nie zapisuje w bazie
// i nie da się jej nią zapchać.

const signingKey = crypto.createHmac('sha256', config.jwtSecret).update('mcp-client').digest()
const signatureOf = (body: string) => crypto.createHmac('sha256', signingKey).update(body).digest('base64url')

export function registerClient(input: unknown): Client {
  const parsed = described.safeParse(input)
  if (!parsed.success || JSON.stringify(parsed.data.redirect_uris).length > 3000) throw new Refusal(400, 'Nieprawidłowy opis programu.')
  const { name, redirectUris } = toClient('', parsed.data)
  const body = Buffer.from(JSON.stringify([name, redirectUris])).toString('base64url')
  return { id: `${body}.${signatureOf(body)}`, name, redirectUris }
}

function registeredClient(id: string): Client | null {
  const [body, signature, ...rest] = id.split('.')
  if (!body || !signature || rest.length) return null
  const [expected, given] = [Buffer.from(signatureOf(body)), Buffer.from(signature)]
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null
  const [name, redirectUris] = JSON.parse(Buffer.from(body, 'base64url').toString())
  return { id, name, redirectUris }
}

// ── Dokument z opisem ────────────────────────────────────────────
// Adres podaje obcy program, a serwer stoi w sieci domowej. Dlatego łączymy się tylko
// z publicznymi adresami IP, bez przekierowań, krótko i z limitem wielkości.

const inside = new net.BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) inside.addSubnet(address, prefix, 'ipv4')
// IPv6: publiczne jest tylko 2000::/3, a w nim tunele, które mogą prowadzić na adres IPv4 z listy wyżej.
const outside6 = new net.BlockList()
outside6.addSubnet('2000::', 3, 'ipv6')
for (const [address, prefix] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]] as const) inside.addSubnet(address, prefix, 'ipv6')

export const isPublicAddress = (address: string) => net.isIPv4(address)
  ? !inside.check(address, 'ipv4')
  : net.isIPv6(address) && outside6.check(address, 'ipv6') && !inside.check(address, 'ipv6')

/** Sprawdza adres w chwili łączenia, więc podmiana DNS po sprawdzeniu nic nie daje. */
const publicLookup: net.LookupFunction = (hostname, options, done) => {
  dns.lookup(hostname, { ...options, all: true }, (err, found) => {
    if (err) return done(err, '')
    if (!found.length || !found.every(a => isPublicAddress(a.address))) return done(new Error('adres spoza internetu'), '')
    if (options.all) done(null, found)
    else done(null, found[0].address, found[0].family)
  })
}

const MAX_SIZE = 64 * 1024

function read(url: string): Promise<{ text: string; cacheControl: string }> {
  return new Promise((resolve, reject) => {
    const options = { lookup: publicLookup, headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) }
    https.get(url, options, response => {
      if (response.statusCode !== 200) {
        response.destroy()
        return reject(new Error(`odpowiedź ${response.statusCode}`))
      }
      const parts: Buffer[] = []
      let size = 0
      response.on('data', (part: Buffer) => {
        size += part.length
        if (size > MAX_SIZE) response.destroy(new Error('za duży dokument'))
        else parts.push(part)
      })
      response.on('end', () => resolve({ text: Buffer.concat(parts).toString(), cacheControl: response.headers['cache-control'] ?? '' }))
      response.on('error', reject)
    }).on('error', reject)
  })
}

/** Osobny obiekt, żeby testy podstawiły odpowiedź zamiast łączyć się z internetem. */
export const network = { read }

const known = new Map<string, { client: Client; until: number }>()

function documentAddress(id: string): boolean {
  if (!URL.canParse(id)) return false
  const url = new URL(id)
  return url.protocol === 'https:' && url.href === id && !url.port && !url.username && !url.password && !url.hash
    && url.pathname !== '/' && !net.isIP(url.hostname) && !url.hostname.startsWith('[')
}

async function documentedClient(id: string): Promise<Client> {
  const saved = known.get(id)
  if (saved && saved.until > Date.now()) return saved.client
  let answer: Awaited<ReturnType<typeof read>>
  try {
    answer = await network.read(id)
  } catch (err) {
    console.error('[mcp] opis programu:', new URL(id).host, (err as Error).message)
    throw new Refusal(400, 'Nie udało się sprawdzić, jaki program chce się połączyć. Spróbuj ponownie za chwilę.')
  }
  const parsed = described.extend({ client_id: z.literal(id) }).safeParse(jsonOf(answer.text))
  if (!parsed.success) throw new Refusal(400, 'Ten program ma nieprawidłowy opis.')
  const client = toClient(id, parsed.data)
  const seconds = /no-store|no-cache/.test(answer.cacheControl) ? 0 : Number(/max-age=(\d+)/.exec(answer.cacheControl)?.[1] ?? 600)
  if (known.size >= 100) known.delete(known.keys().next().value!)
  known.set(id, { client, until: Date.now() + Math.min(seconds, 86_400) * 1000 })
  return client
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export async function findClient(id: string): Promise<Client> {
  const client = documentAddress(id) ? await documentedClient(id) : registeredClient(id)
  if (!client) throw new Refusal(400, 'Nie znamy tego programu. Usuń w nim to połączenie i dodaj je od nowa.')
  return client
}
