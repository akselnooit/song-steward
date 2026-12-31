-- Tymczasowe pełne teksty pieśni na czas przeglądu propozycji AI (do usunięcia po zakończeniu).
CREATE TABLE public.song_lyrics (
  song_id    UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  language   TEXT NOT NULL CHECK (language ~ '^[a-z]{2}$'),
  body       TEXT NOT NULL CHECK (char_length(btrim(body)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (song_id, language)
);

ALTER TABLE public.song_lyrics ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_full_access ON public.song_lyrics FOR ALL TO authenticated USING (true) WITH CHECK (true);
