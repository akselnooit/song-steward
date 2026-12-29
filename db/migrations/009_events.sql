-- Własna nazwa nabożeństwa, zwykle z kalendarza zboru. Pusta = wystarczy kategoria.
ALTER TABLE public.services
  ADD COLUMN title TEXT CHECK (title = btrim(title) AND length(title) BETWEEN 1 AND 120);

-- Nabożeństwa już przyjęte z kalendarza dostają nazwę swojego wydarzenia, bez dopisku „- Obóz…”.
UPDATE public.services s
   SET title = left(btrim(regexp_replace(g.title, '\s-\s[^-]*(obóz|camp|konferencja).*$', '', 'i')), 120)
  FROM public.service_suggestions g
 WHERE g.key = s.calendar_key AND btrim(g.title) <> '';

-- Obozy, konferencje i odwiedziny z kalendarza zboru. Nabożeństwo należy do wydarzenia przez miejsce
-- i datę, więc nikt niczego nie przypisuje, a zmiana terminu niczego nie psuje. Minione zostają.
CREATE TABLE public.events (
  key          TEXT PRIMARY KEY,   -- stały identyfikator wpisu w kalendarzu
  name         TEXT NOT NULL,
  starts_on    DATE NOT NULL,
  ends_on      DATE NOT NULL,
  location_ids UUID[] NOT NULL,    -- zwykle jedno; dwa, gdy wpis jest w kalendarzach obu zborów
  CHECK (ends_on > starts_on)
);

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_full_access ON public.events FOR ALL TO authenticated USING (true) WITH CHECK (true);
