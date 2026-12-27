-- Własne logowanie i zarządzanie użytkownikami. Schemat `auth` widzi tylko serwer
-- aplikacji (rola `web`); PostgREST wystawia wyłącznie `public`.
-- Żaden sekret nie leży tu wprost: sesje, zaproszenia i kody to skróty SHA-256.

CREATE SCHEMA auth;

CREATE TABLE auth.users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  email         TEXT UNIQUE CHECK (email = lower(email)),
  telegram_id   TEXT UNIQUE,
  telegram_name TEXT,
  is_admin      BOOLEAN NOT NULL DEFAULT false,
  blocked_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.worship_leaders
  ADD CONSTRAINT worship_leaders_auth_user_id_fkey
  FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE TABLE auth.sessions (
  key_hash     TEXT PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device       TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX sessions_user ON auth.sessions (user_id);

CREATE TABLE auth.passkeys (
  id           TEXT PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  public_key   BYTEA NOT NULL,
  counter      BIGINT NOT NULL,
  transports   TEXT[] NOT NULL DEFAULT '{}',
  device       TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ
);
CREATE INDEX passkeys_user ON auth.passkeys (user_id);

-- Jednorazowe zaproszenie; tym samym linkiem odzyskuje się utracony dostęp.
CREATE TABLE auth.invites (
  key_hash   TEXT PRIMARY KEY,
  user_id    UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE auth.challenges (
  challenge   TEXT PRIMARY KEY,
  user_id     UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prośba urządzenia czekająca na „Tak" w Telegramie. `user_id` puste = logowanie,
-- wypełnione = podpięcie Telegrama do tego konta.
CREATE TABLE auth.telegram_requests (
  id            TEXT PRIMARY KEY,
  key_hash      TEXT NOT NULL,
  user_id       UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  invite_hash   TEXT,
  code          TEXT NOT NULL,
  answer        TEXT CHECK (answer IN ('yes', 'no')),
  telegram_id   TEXT,
  telegram_name TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- `user_id` puste = adres spoza listy. Wiersz powstaje i tak, żeby odpowiedź
-- nie zdradzała, kto ma konto.
CREATE TABLE auth.email_codes (
  id         TEXT PRIMARY KEY,
  key_hash   TEXT NOT NULL,
  user_id    UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  used       BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Uprawnienia. Role zakłada `server/migrate.ts` (hasła są w .env na serwerze).
-- `authenticated` = zalogowany: pełny dostęp do danych aplikacji, zero do `auth`.
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;

GRANT USAGE ON SCHEMA auth TO web;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO web;
ALTER DEFAULT PRIVILEGES IN SCHEMA auth GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO web;

DO $$
DECLARE tbl TEXT;
BEGIN
  FOR tbl IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('CREATE POLICY auth_full_access ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)', tbl);
  END LOOP;
END $$;
