-- Szukanie po tekście pieśni na ekranie nabożeństwa. Liczy baza, więc teksty nie leżą w telefonie.
-- Od teraz `song_lyrics` jest potrzebne na stałe, a nie tylko na czas przeglądu propozycji AI.

/* Same słowa małymi literami, bez polskich i norweskich znaków: tak samo jak `fold` w src/lib/search.ts.
   Znaki diakrytyczne znikają przed zmianą na małe litery, więc wynik nie zależy od ustawień bazy. */
CREATE FUNCTION public.fold_text(p_text TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT ' ' || btrim(regexp_replace(
    lower(replace(replace(replace(translate(
      regexp_replace(normalize(p_text, NFD), '[\u0300-\u036f]', '', 'g'),
      'ŁłØø', 'LlOo'), 'Æ', 'ae'), 'æ', 'ae'), 'ß', 'ss')),
    '[^a-z0-9]+', ' ', 'g')) || ' '
$$;

ALTER TABLE public.song_lyrics ADD COLUMN folded TEXT GENERATED ALWAYS AS (public.fold_text(body)) STORED;

/* Pieśni, w których wpisane słowa stoją w tej samej kolejności. Między nimi mogą być najwyżej trzy inne,
   a każde wystarczy zacząć. Najpierw te, w których fragment stoi dokładnie tak, jak go wpisano. */
CREATE FUNCTION public.search_lyrics(p_query TEXT, p_limit INT DEFAULT 8)
RETURNS TABLE (song_id UUID, language TEXT, body TEXT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH asked AS (
    SELECT words, ' ' || replace(words, ' ', '[a-z0-9]*( [a-z0-9]+){0,3} ') AS pattern
      FROM (SELECT btrim(fold_text(left(p_query, 200))) AS words) q
     WHERE length(words) >= 3
  ), hits AS (
    SELECT DISTINCT ON (l.song_id) l.song_id, l.language, l.body, position(' ' || a.words IN l.folded) > 0 AS exact
      FROM song_lyrics l, asked a
     WHERE (SELECT bool_and(position(' ' || w IN l.folded) > 0) FROM unnest(string_to_array(a.words, ' ')) w)
       AND l.folded ~ a.pattern
     ORDER BY l.song_id, exact DESC, l.language <> 'pl', l.language
  )
  SELECT h.song_id, h.language, h.body
    FROM hits h JOIN songs s ON s.id = h.song_id JOIN collections c ON c.id = s.collection_id
   ORDER BY h.exact DESC, c.short_name, s.number
   LIMIT least(p_limit, 20)
$$;

REVOKE EXECUTE ON FUNCTION public.fold_text, public.search_lyrics FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fold_text, public.search_lyrics TO authenticated;
