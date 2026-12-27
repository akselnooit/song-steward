import crypto from 'node:crypto'
import type { Context } from 'hono'
import { config } from './config.ts'
import { requireUser } from './sessions.ts'

// Zapytania o dane aplikacji idą do PostgREST-a, który stoi w sieci wewnętrznej.
// Przeglądarka nigdy nie widzi tokenu: serwer sprawdza sesję i sam podpisuje
// krótki JWT z rolą `authenticated`.

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

function tokenFor(userId: string): string {
  const body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    role: 'authenticated', sub: userId, exp: Math.floor(Date.now() / 1000) + 60,
  })}`
  return `${body}.${crypto.createHmac('sha256', config.jwtSecret).update(body).digest('base64url')}`
}

const PASS_IN = ['accept', 'content-type', 'prefer', 'range', 'range-unit']
const PASS_OUT = ['content-type', 'content-range', 'preference-applied', 'location']

export async function proxyRest(c: Context): Promise<Response> {
  const user = await requireUser(c)
  const url = new URL(c.req.url)
  const headers = new Headers({ Authorization: `Bearer ${tokenFor(user.id)}` })
  for (const name of PASS_IN) {
    const value = c.req.header(name)
    if (value) headers.set(name, value)
  }
  const hasBody = !['GET', 'HEAD'].includes(c.req.method)
  const answer = await fetch(config.restUrl + url.pathname.slice('/rest/v1'.length) + url.search, {
    method: c.req.method,
    headers,
    body: hasBody ? await c.req.arrayBuffer() : undefined,
    signal: AbortSignal.timeout(15_000),
  })
  const out = new Headers({ 'Cache-Control': 'no-store' })
  for (const name of PASS_OUT) {
    const value = answer.headers.get(name)
    if (value) out.set(name, value)
  }
  return new Response(answer.body, { status: answer.status, headers: out })
}
