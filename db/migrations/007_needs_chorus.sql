-- Czy przy pieśni warto dopisać wers refrenu do szukania. `false` ustawia administrator, gdy pieśń
-- nie ma refrenu albo refren zaczyna się tak jak tytuł. Dzięki temu nie wraca ona na listę do dopisania.

ALTER TABLE public.songs ADD COLUMN needs_chorus BOOLEAN NOT NULL DEFAULT true;
