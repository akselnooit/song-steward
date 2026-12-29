-- Początki pieśni, po których się szuka, choć nie są tytułem: norweski początek i pierwszy wers
-- refrenu. Jeden wers na wiersz. Limit długości pilnuje, żeby nie trafił tu cały tekst pieśni,
-- bo na to nie mamy zgody wydawcy.

CREATE TABLE public.song_lines (
  song_id    UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  part       TEXT NOT NULL CHECK (part IN ('verse', 'chorus')),
  language   TEXT NOT NULL CHECK (language IN ('pl', 'no')),
  text       TEXT NOT NULL CHECK (char_length(btrim(text)) BETWEEN 1 AND 120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (song_id, part, language)
);

ALTER TABLE public.song_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_full_access ON public.song_lines FOR ALL TO authenticated USING (true) WITH CHECK (true);
