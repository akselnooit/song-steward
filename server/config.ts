// Ustawienia serwera ze zmiennych środowiskowych. Brak czegoś, bez czego aplikacja
// byłaby niebezpieczna albo martwa, zatrzymuje start zamiast wychodzić w praniu.

function required(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`Brak zmiennej środowiskowej ${name}`)
  return value
}

const optional = (name: string) => process.env[name]?.trim() ?? ''

export const config = {
  port: Number(optional('PORT') || 3000),
  databaseUrl: required('DATABASE_URL'),
  restUrl: required('REST_URL').replace(/\/+$/, ''),
  jwtSecret: required('JWT_SECRET'),
  /** Adres, pod którym aplikację widzą użytkownicy, bez ukośnika na końcu. */
  publicUrl: required('PUBLIC_URL').replace(/\/+$/, ''),
  version: optional('APP_VERSION') || 'dev',
  telegramToken: optional('TELEGRAM_BOT_TOKEN'),
  google: { id: optional('GOOGLE_CLIENT_ID'), secret: optional('GOOGLE_CLIENT_SECRET') },
  /** Klucz publiczny `age`, którym szyfrujemy kopie na Dysku. */
  ageRecipient: optional('BACKUP_AGE_RECIPIENT'),
  smtp: {
    host: optional('SMTP_HOST'),
    port: Number(optional('SMTP_PORT') || 465),
    user: optional('SMTP_USER'),
    password: optional('SMTP_PASSWORD'),
    from: optional('SMTP_FROM') || optional('SMTP_USER'),
  },
}

if (config.jwtSecret.length < 32) throw new Error('JWT_SECRET musi mieć co najmniej 32 znaki')

export const isSecure = config.publicUrl.startsWith('https://')
export const emailReady = config.smtp.host !== '' && config.smtp.from !== ''
export const driveReady = config.google.id !== '' && config.google.secret !== '' && config.ageRecipient.startsWith('age1')
export const telegramReady = config.telegramToken !== ''
