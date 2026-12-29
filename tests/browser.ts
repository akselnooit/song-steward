import './env.ts'
import { SoftwarePasskey } from './passkey.ts'

// Osoba z przeglądarką: wspólna dla testów logowania i testów MCP.

const { app } = await import('../server/app.ts')
const { createInvite } = await import('../server/invites.ts')
const { createUser } = await import('../server/users.ts')

/** Przeglądarka: pamięta ciasteczko i wysyła je dalej. */
export class Browser {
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

export const keyOf = (inviteUrl: string) => inviteUrl.split('/#/invite/')[1]

export async function join(browser: Browser, inviteUrl: string, passkey = new SoftwarePasskey()) {
  const invite = keyOf(inviteUrl)
  const { data } = await browser.post('/api/account/passkey/options', { invite })
  const result = await browser.post('/api/account/passkey', { invite, response: passkey.register(data) })
  return { result, passkey }
}

/** Zalogowana osoba z nowym kontem. */
export async function signedIn(name: string, leaderId: string | null = null, isAdmin = false) {
  const browser = new Browser()
  const id = await createUser({ name, leaderId }, isAdmin)
  await join(browser, await createInvite(id))
  return { browser, id }
}

export const admin = () => signedIn('Admin', null, true)
