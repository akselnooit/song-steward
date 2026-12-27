import crypto from 'node:crypto'

// Programowy klucz dostępu: robi to samo co Face ID w telefonie, żeby dało się
// sprawdzić całą drogę rejestracji i logowania bez urządzenia.

const ORIGIN = 'http://localhost:3000'
const b64 = (data: Buffer) => data.toString('base64url')
const sha256 = (data: Buffer | string) => crypto.createHash('sha256').update(data).digest()

function cbor(value: unknown): Buffer {
  const head = (major: number, n: number) =>
    n < 24 ? Buffer.from([major << 5 | n]) : n < 256 ? Buffer.from([major << 5 | 24, n]) : Buffer.from([major << 5 | 25, n >> 8, n & 255])
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value)
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)])
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value])
  const entries = [...(value as Map<unknown, unknown>)]
  return Buffer.concat([head(5, entries.length), ...entries.flatMap(([k, v]) => [cbor(k), cbor(v)])])
}

export class SoftwarePasskey {
  id = crypto.randomBytes(16)
  counter = 0
  origin: string
  keys = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  constructor(origin = ORIGIN) { this.origin = origin }

  private authData(attested?: Buffer) {
    const flags = 0x05 | (attested ? 0x40 : 0)   // obecność i weryfikacja użytkownika
    const count = Buffer.alloc(4)
    count.writeUInt32BE(++this.counter)
    return Buffer.concat([sha256('localhost'), Buffer.from([flags]), count, attested ?? Buffer.alloc(0)])
  }

  private clientData(type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }))
  }

  register(options: { challenge: string }) {
    const jwk = this.keys.publicKey.export({ format: 'jwk' })
    const cose = cbor(new Map<number, unknown>([
      [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, 'base64url')], [-3, Buffer.from(jwk.y!, 'base64url')],
    ]))
    const attested = Buffer.concat([Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, cose])
    const attestationObject = cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', this.authData(attested)]]))
    return {
      id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {},
      response: { clientDataJSON: b64(this.clientData('webauthn.create', options.challenge)), attestationObject: b64(attestationObject), transports: ['internal'] },
    }
  }

  login(options: { challenge: string }) {
    const clientData = this.clientData('webauthn.get', options.challenge)
    const authenticatorData = this.authData()
    const signature = crypto.sign('sha256', Buffer.concat([authenticatorData, sha256(clientData)]), this.keys.privateKey)
    return {
      id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {},
      response: { clientDataJSON: b64(clientData), authenticatorData: b64(authenticatorData), signature: b64(signature) },
    }
  }
}
