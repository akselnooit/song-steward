// Ustawienia testów. Importowane przed serwerem, bo ten czyta je przy starcie.
Object.assign(process.env, {
  DATABASE_URL: 'postgres://web:test@127.0.0.1:54390/songsteward',
  ADMIN_DATABASE_URL: 'postgres://songsteward:test@127.0.0.1:54390/songsteward',
  WEB_DB_PASSWORD: 'test',
  REST_DB_PASSWORD: 'test',
  REST_URL: 'http://127.0.0.1:54391',
  JWT_SECRET: 'test-secret-test-secret-test-secret!',
  PUBLIC_URL: 'http://localhost:3000',
  TELEGRAM_BOT_TOKEN: '123456:test',
  SMTP_HOST: 'smtp.test',
  SMTP_USER: 'kody@zbor.test',
})
