-- Dostępy dla programów z obsługą MCP (asystentów AI). Każdy należy do jednego użytkownika,
-- który zalogował się swoim kontem i wyraził zgodę. Klucze i kody to skróty SHA-256.

CREATE TABLE auth.connections (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id    TEXT NOT NULL,
  -- Nazwę podaje sam program, a `client_host` mówi, dokąd wróciła przeglądarka.
  client_name  TEXT NOT NULL,
  client_host  TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  -- Odcięty dostęp traci klucze, ale wiersz zostaje, żeby dało się przejrzeć jego historię.
  ended_at     TIMESTAMPTZ,
  ended_by     TEXT CHECK (ended_by IN ('user', 'admin', 'program', 'misuse', 'expired')),
  CHECK ((ended_at IS NULL) = (ended_by IS NULL))
);
CREATE INDEX connections_user ON auth.connections (user_id);

-- `access` otwiera dane przez godzinę, `refresh` wymienia się na nową parę i działa raz.
CREATE TABLE auth.connection_keys (
  key_hash      TEXT PRIMARY KEY,
  connection_id UUID NOT NULL REFERENCES auth.connections(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  expires_at    TIMESTAMPTZ NOT NULL,
  used_at       TIMESTAMPTZ
);
CREATE INDEX connection_keys_connection ON auth.connection_keys (connection_id);

-- Jednorazowy kod, który program wymienia na klucze zaraz po zgodzie. Zużyty zostaje do
-- wygaśnięcia, żeby druga próba z tym samym kodem odcięła dostęp.
CREATE TABLE auth.connection_codes (
  code_hash     TEXT PRIMARY KEY,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id     TEXT NOT NULL,
  client_name   TEXT NOT NULL,
  client_host   TEXT NOT NULL,
  redirect_uri  TEXT NOT NULL,
  challenge     TEXT NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  used_at       TIMESTAMPTZ,
  connection_id UUID REFERENCES auth.connections(id) ON DELETE SET NULL
);

-- Dziennik: każde wywołanie narzędzia, o co pytano i co wróciło. Wpis powstaje przed wykonaniem,
-- więc `ok` puste = wywołanie przerwane w połowie (np. restart serwera).
CREATE TABLE auth.connection_log (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  connection_id UUID NOT NULL REFERENCES auth.connections(id) ON DELETE CASCADE,
  at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  tool          TEXT NOT NULL,
  input         JSONB NOT NULL,
  ok            BOOLEAN,
  summary       TEXT
);
CREATE INDEX connection_log_connection ON auth.connection_log (connection_id, id DESC);
