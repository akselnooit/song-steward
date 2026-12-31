-- Dopuszcza dowolny dwuliterowy kod języka (np. en, de, nl dla pieśni bez wersji norweskiej).
ALTER TABLE public.song_lines DROP CONSTRAINT IF EXISTS song_lines_language_check;
ALTER TABLE public.song_lines ADD CONSTRAINT song_lines_language_check CHECK (language ~ '^[a-z]{2}$');
