-- Propozycje nabożeństw z kalendarza zboru. To nie są nabożeństwa: nie liczą się do statystyk ani
-- historii, a każda przesyłka z kalendarza podmienia całą tabelę. Nabożeństwo powstaje dopiero,
-- gdy ktoś przyjmie propozycję.

CREATE TABLE public.service_suggestions (
  key         TEXT PRIMARY KEY,   -- stały identyfikator wydarzenia w kalendarzu
  location_id UUID NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.service_categories(id) ON DELETE SET NULL,   -- puste = nie wiadomo
  date        DATE NOT NULL,
  start_time  TIME NOT NULL,
  title       TEXT NOT NULL
);

ALTER TABLE public.service_suggestions ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_full_access ON public.service_suggestions FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- Z którego wydarzenia powstało nabożeństwo i jaki termin miało ono wtedy w kalendarzu. Inny termin
-- w nowej przesyłce znaczy, że zbór przesunął spotkanie, a nie że ktoś świadomie wpisał inną godzinę.
ALTER TABLE public.services
  ADD COLUMN calendar_key   TEXT,
  ADD COLUMN calendar_start TIMESTAMP,
  ADD CONSTRAINT services_calendar_link CHECK ((calendar_key IS NULL) = (calendar_start IS NULL));
