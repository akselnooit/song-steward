-- Samodzielne prośby o dostęp i kopie zapasowe na Dysku Google.

-- Konto z `requested_at` czeka na decyzję administratora i niczego jeszcze nie otwiera.
ALTER TABLE auth.users ADD COLUMN requested_at TIMESTAMPTZ;

-- `name` wypełnione = to prośba o nowe konto, a nie logowanie.
ALTER TABLE auth.challenges ADD COLUMN name TEXT, ADD COLUMN new_user_id UUID;
ALTER TABLE auth.telegram_requests ADD COLUMN name TEXT;
ALTER TABLE auth.email_codes ADD COLUMN name TEXT, ADD COLUMN email TEXT;

-- Najwyżej jedno połączenie z Dyskiem. Zakres `drive.file`: widać tylko pliki utworzone przez aplikację.
CREATE TABLE auth.drive (
  only_row      BOOLEAN PRIMARY KEY DEFAULT true CHECK (only_row),
  refresh_token TEXT NOT NULL,
  folder_id     TEXT NOT NULL,
  folder_url    TEXT NOT NULL,
  account       TEXT,
  connected_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE auth.backups (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  file_id    TEXT,
  url        TEXT,
  size       BIGINT,
  -- Puste = kopia dotarła na Dysk i suma kontrolna się zgadza.
  error      TEXT
);
