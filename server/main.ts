import { serve } from '@hono/node-server'
import { app } from './app.ts'
import { config, telegramReady } from './config.ts'
import { pool, sweep } from './db.ts'
import { connectBot } from './telegram.ts'

const server = serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, () => {
  console.log(`[server] działa na porcie ${config.port}, wersja ${config.version}`)
})

const tidy = () => sweep().catch(err => console.error('[db] sprzątanie:', err.message))
tidy()
setInterval(tidy, 60 * 60 * 1000)

// Telegram albo sieć mogą wstać później niż my, więc próbujemy do skutku.
async function connect() {
  try {
    await connectBot()
  } catch (err) {
    console.error('[telegram]', (err as Error).message)
    setTimeout(connect, 60_000)
  }
}
if (telegramReady) connect()

function stop() {
  server.close(() => pool.end().then(() => process.exit(0)))
  setTimeout(() => process.exit(0), 5000).unref()
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
