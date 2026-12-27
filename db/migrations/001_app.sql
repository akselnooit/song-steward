-- Dane aplikacji: ten sam kształt co w dawnym Supabase, minus dwie rzeczy, które
-- przejęło własne logowanie (schemat `auth`): `worship_leaders.email` zniknęło,
-- a `worship_leaders.auth_user_id` wskazuje na `auth.users` w tej bazie.
-- Migracje uruchamia `server/migrate.ts`, każdą w osobnej transakcji.

CREATE TABLE public.collections (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  short_name TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE public.songs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id UUID REFERENCES public.collections(id) ON DELETE CASCADE,
  number        INTEGER NOT NULL,
  title         TEXT NOT NULL,
  author        TEXT,
  author_image  TEXT,
  author_id     TEXT,
  original_key  TEXT,
  minor         BOOLEAN,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (collection_id, number)
);

CREATE TABLE public.tag_categories (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL UNIQUE,
  user_editable BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE public.tags (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID REFERENCES public.tag_categories(id) ON DELETE SET NULL,
  name        TEXT NOT NULL UNIQUE,
  description TEXT,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE public.song_tags (
  song_id         UUID REFERENCES public.songs(id) ON DELETE CASCADE,
  tag_id          UUID REFERENCES public.tags(id) ON DELETE CASCADE,
  source          TEXT NOT NULL DEFAULT 'confirmed' CHECK (source IN ('confirmed', 'user', 'ai')),
  pending_removal BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (song_id, tag_id)
);
CREATE INDEX song_tags_tag ON public.song_tags (tag_id);

CREATE TABLE public.locations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE public.service_categories (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE public.worship_leaders (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name         TEXT NOT NULL,
  auth_user_id UUID UNIQUE,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE public.services (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id       UUID NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  category_id       UUID NOT NULL REFERENCES public.service_categories(id) ON DELETE RESTRICT,
  worship_leader_id UUID REFERENCES public.worship_leaders(id) ON DELETE SET NULL,
  date              DATE NOT NULL,
  start_time        TIME NOT NULL,
  notes             TEXT,
  created_at        TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT services_start_time_quarter CHECK (
    EXTRACT(MINUTE FROM start_time) IN (0, 15, 30, 45) AND EXTRACT(SECOND FROM start_time) = 0
  )
);
CREATE UNIQUE INDEX services_unique_slot ON public.services (date, start_time, location_id);

CREATE TABLE public.service_songs (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID REFERENCES public.services(id) ON DELETE CASCADE,
  song_id    UUID REFERENCES public.songs(id) ON DELETE CASCADE,
  status     TEXT NOT NULL CHECK (status IN ('planned', 'sung')),
  song_order INTEGER,
  added_at   TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX service_songs_service ON public.service_songs (service_id);
CREATE INDEX service_songs_song ON public.service_songs (song_id);

-- Najczęściej śpiewane pieśni z filtrami
CREATE OR REPLACE FUNCTION public.get_top_sung(
  p_location_id       UUID    DEFAULT NULL,
  p_leader_id         UUID    DEFAULT NULL,
  p_months            INT     DEFAULT NULL,
  p_tag_ids_include   UUID[]  DEFAULT '{}',
  p_tag_ids_exclude   UUID[]  DEFAULT '{}',
  p_limit             INT     DEFAULT 5
) RETURNS TABLE (
  id                    UUID,
  collection_short_name TEXT,
  number                INT,
  title                 TEXT,
  author                TEXT,
  original_key          TEXT,
  minor                 BOOLEAN,
  sung_count            BIGINT
) LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  SELECT
    s.id,
    c.short_name AS collection_short_name,
    s.number,
    s.title,
    s.author,
    s.original_key,
    s.minor,
    COUNT(ss.id)::BIGINT AS sung_count
  FROM songs s
  JOIN collections c ON c.id = s.collection_id
  JOIN service_songs ss ON ss.song_id = s.id AND ss.status = 'sung'
  JOIN services svc    ON svc.id = ss.service_id
  WHERE
    (p_location_id IS NULL OR svc.location_id = p_location_id)
    AND (p_leader_id IS NULL OR svc.worship_leader_id = p_leader_id)
    AND (p_months IS NULL OR svc.date >= (CURRENT_DATE - (p_months || ' months')::INTERVAL)::DATE)
    AND (
      array_length(p_tag_ids_include, 1) IS NULL OR (
        SELECT COUNT(*) FROM song_tags st
        WHERE st.song_id = s.id AND st.tag_id = ANY(p_tag_ids_include)
      ) = array_length(p_tag_ids_include, 1)
    )
    AND (
      array_length(p_tag_ids_exclude, 1) IS NULL OR NOT EXISTS (
        SELECT 1 FROM song_tags st
        WHERE st.song_id = s.id AND st.tag_id = ANY(p_tag_ids_exclude)
      )
    )
  GROUP BY s.id, c.short_name, s.number, s.title, s.author, s.original_key, s.minor
  ORDER BY sung_count DESC
  LIMIT p_limit;
$$;

-- Nigdy nieśpiewane pieśni z filtrami
CREATE OR REPLACE FUNCTION public.get_never_sung(
  p_location_id       UUID    DEFAULT NULL,
  p_leader_id         UUID    DEFAULT NULL,
  p_months            INT     DEFAULT NULL,
  p_tag_ids_include   UUID[]  DEFAULT '{}',
  p_tag_ids_exclude   UUID[]  DEFAULT '{}',
  p_limit             INT     DEFAULT 5
) RETURNS TABLE (
  id                    UUID,
  collection_short_name TEXT,
  number                INT,
  title                 TEXT,
  author                TEXT,
  original_key          TEXT,
  minor                 BOOLEAN
) LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  SELECT
    s.id,
    c.short_name AS collection_short_name,
    s.number,
    s.title,
    s.author,
    s.original_key,
    s.minor
  FROM songs s
  JOIN collections c ON c.id = s.collection_id
  WHERE
    NOT EXISTS (
      SELECT 1
      FROM service_songs ss
      JOIN services svc ON svc.id = ss.service_id
      WHERE ss.song_id = s.id
        AND ss.status = 'sung'
        AND (p_location_id IS NULL OR svc.location_id = p_location_id)
        AND (p_leader_id IS NULL OR svc.worship_leader_id = p_leader_id)
        AND (p_months IS NULL OR svc.date >= (CURRENT_DATE - (p_months || ' months')::INTERVAL)::DATE)
    )
    AND (
      array_length(p_tag_ids_include, 1) IS NULL OR (
        SELECT COUNT(*) FROM song_tags st
        WHERE st.song_id = s.id AND st.tag_id = ANY(p_tag_ids_include)
      ) = array_length(p_tag_ids_include, 1)
    )
    AND (
      array_length(p_tag_ids_exclude, 1) IS NULL OR NOT EXISTS (
        SELECT 1 FROM song_tags st
        WHERE st.song_id = s.id AND st.tag_id = ANY(p_tag_ids_exclude)
      )
    )
  ORDER BY c.short_name, s.number
  LIMIT p_limit;
$$;
