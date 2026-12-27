// Doprowadza bazę do stanu z `db/migrations`. Uruchamia się przed serwerem, jako jedyny
// z prawami właściciela bazy: node server/migrate.ts
import { readdir, readFile } from 'node:fs/promises'
import pg from 'pg'

const need = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`Brak zmiennej środowiskowej ${name}`)
  return value
}

const client = new pg.Client({ connectionString: need('ADMIN_DATABASE_URL') })
await client.connect()

try {
  // Dwa równoczesne uruchomienia nie mogą sobie wejść w drogę.
  await client.query('SELECT pg_advisory_lock(727274)')

  const { rows: roles } = await client.query('SELECT rolname FROM pg_roles')
  const known = new Set(roles.map(r => r.rolname))
  if (!known.has('authenticated')) await client.query('CREATE ROLE authenticated NOLOGIN')
  for (const [role, options, password] of [
    ['web', 'LOGIN', need('WEB_DB_PASSWORD')],
    ['authenticator', 'LOGIN NOINHERIT', need('REST_DB_PASSWORD')],
  ]) {
    if (!known.has(role)) await client.query(`CREATE ROLE ${role} ${options}`)
    await client.query(`ALTER ROLE ${role} PASSWORD ${client.escapeLiteral(password)}`)
    await client.query(`GRANT authenticated TO ${role}`)
  }

  await client.query('CREATE TABLE IF NOT EXISTS public.schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())')
  const { rows: applied } = await client.query('SELECT name FROM public.schema_migrations')
  const done = new Set(applied.map(r => r.name))
  const folder = new URL('../db/migrations/', import.meta.url)
  for (const name of (await readdir(folder)).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(name)) continue
    await client.query('BEGIN')
    try {
      await client.query(await readFile(new URL(name, folder), 'utf8'))
      await client.query('INSERT INTO public.schema_migrations (name) VALUES ($1)', [name])
      await client.query('COMMIT')
      console.log(`[migrate] ${name}`)
    } catch (err) {
      await client.query('ROLLBACK')
      throw new Error(`Migracja ${name} nie przeszła: ${(err as Error).message}`)
    }
  }
  // Lista migracji to nie są dane aplikacji.
  await client.query('REVOKE ALL ON public.schema_migrations FROM authenticated')
  await client.query(`NOTIFY pgrst, 'reload schema'`)
  console.log('[migrate] baza aktualna')
} finally {
  await client.end()
}
