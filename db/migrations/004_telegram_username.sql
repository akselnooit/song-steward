-- Dostęp z góry: administrator wpisuje nazwę z Telegrama, a pierwsze logowanie z tego konta
-- zamienia ją na stały identyfikator (`telegram_id`). Nazwę można w Telegramie zmienić
-- albo oddać komuś innemu, więc nie może zostać kluczem na stałe.
ALTER TABLE auth.users ADD COLUMN telegram_username TEXT UNIQUE CHECK (telegram_username ~ '^[a-z0-9_]{4,32}$');

-- Tylko prawdziwa nazwa konta. `telegram_name` bywa imieniem, a imię każdy wpisuje sobie sam.
ALTER TABLE auth.telegram_requests ADD COLUMN telegram_username TEXT;
