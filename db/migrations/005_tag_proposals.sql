-- Propozycje zmian w tagach od AI. Działają od razu: dodany tag liczy się w filtrach, a zabrany
-- już nie. Potem człowiek je zatwierdza albo odrzuca. To osobna kolejka od moderacji zmian,
-- które robią użytkownicy.

CREATE TABLE public.tag_proposals (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  song_id    UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  tag_id     UUID NOT NULL REFERENCES public.tags(id) ON DELETE CASCADE,
  action     TEXT NOT NULL CHECK (action IN ('add', 'remove')),
  reason     TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Puste = czeka na decyzję. Rozstrzygnięte zostają, żeby AI nie proponowało drugi raz tego samego.
  accepted   BOOLEAN,
  decided_at TIMESTAMPTZ,
  CHECK ((accepted IS NULL) = (decided_at IS NULL))
);
CREATE UNIQUE INDEX tag_proposals_open ON public.tag_proposals (song_id, tag_id) WHERE accepted IS NULL;
CREATE INDEX tag_proposals_tag ON public.tag_proposals (tag_id);

ALTER TABLE public.tag_proposals ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_full_access ON public.tag_proposals FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- Która otwarta propozycja stoi za tym wierszem. Puste = wiersz nie czeka na decyzję o AI.
ALTER TABLE public.song_tags ADD COLUMN proposal_id UUID REFERENCES public.tag_proposals(id) ON DELETE SET NULL;
CREATE INDEX song_tags_proposal ON public.song_tags (proposal_id);

-- Zapisuje propozycję i od razu ją stosuje. Zwraca NULL, gdy nie ma czego zmieniać, tag jest
-- tylko do odczytu albo tę samą propozycję ktoś już odrzucił.
CREATE FUNCTION public.propose_tag_change(p_song_id UUID, p_tag_id UUID, p_action TEXT, p_reason TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  has_tag  BOOLEAN := EXISTS (SELECT 1 FROM song_tags WHERE song_id = p_song_id AND tag_id = p_tag_id);
  new_id   UUID;
BEGIN
  IF has_tag = (p_action = 'add')
     OR EXISTS (SELECT 1 FROM song_tags WHERE song_id = p_song_id AND tag_id = p_tag_id AND (pending_removal OR proposal_id IS NOT NULL))
     OR EXISTS (SELECT 1 FROM tag_proposals WHERE song_id = p_song_id AND tag_id = p_tag_id AND action = p_action AND accepted = false)
     OR NOT EXISTS (SELECT 1 FROM tags t JOIN tag_categories c ON c.id = t.category_id WHERE t.id = p_tag_id AND c.user_editable)
  THEN RETURN NULL; END IF;

  INSERT INTO tag_proposals (song_id, tag_id, action, reason) VALUES (p_song_id, p_tag_id, p_action, p_reason) RETURNING id INTO new_id;
  IF p_action = 'add' THEN
    INSERT INTO song_tags (song_id, tag_id, source, proposal_id) VALUES (p_song_id, p_tag_id, 'ai', new_id);
  ELSE
    UPDATE song_tags SET pending_removal = true, proposal_id = new_id WHERE song_id = p_song_id AND tag_id = p_tag_id;
  END IF;
  RETURN new_id;
END $$;

-- Jedna decyzja o wielu propozycjach: część przyjęta, część odrzucona, wszystko albo nic.
CREATE FUNCTION public.decide_tag_proposals(p_accept UUID[], p_reject UUID[])
RETURNS VOID LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  UPDATE song_tags st SET source = 'confirmed', proposal_id = NULL
    FROM tag_proposals p WHERE st.proposal_id = p.id AND p.id = ANY(p_accept) AND p.action = 'add';
  UPDATE song_tags st SET pending_removal = false, proposal_id = NULL
    FROM tag_proposals p WHERE st.proposal_id = p.id AND p.id = ANY(p_reject) AND p.action = 'remove';
  DELETE FROM song_tags st USING tag_proposals p WHERE st.proposal_id = p.id
    AND ((p.id = ANY(p_accept) AND p.action = 'remove') OR (p.id = ANY(p_reject) AND p.action = 'add'));
  UPDATE tag_proposals SET accepted = id = ANY(p_accept), decided_at = NOW()
    WHERE accepted IS NULL AND id = ANY(p_accept || p_reject);
$$;

-- „Cofnij": propozycje znowu czekają i znowu działają tak jak przed decyzją.
CREATE FUNCTION public.reopen_tag_proposals(p_ids UUID[])
RETURNS VOID LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  INSERT INTO song_tags (song_id, tag_id, source, pending_removal, proposal_id)
    SELECT song_id, tag_id, CASE action WHEN 'add' THEN 'ai' ELSE 'confirmed' END, action = 'remove', id
      FROM tag_proposals WHERE id = ANY(p_ids) AND accepted IS NOT NULL
    ON CONFLICT (song_id, tag_id) DO UPDATE SET proposal_id = excluded.proposal_id, pending_removal = excluded.pending_removal,
      source = CASE WHEN excluded.source = 'ai' THEN 'ai' ELSE song_tags.source END;
  UPDATE tag_proposals SET accepted = NULL, decided_at = NULL WHERE id = ANY(p_ids);
$$;

REVOKE EXECUTE ON FUNCTION public.propose_tag_change, public.decide_tag_proposals, public.reopen_tag_proposals FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.propose_tag_change, public.decide_tag_proposals, public.reopen_tag_proposals TO authenticated;
