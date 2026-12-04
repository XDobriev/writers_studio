ALTER TABLE public.chapter_characters
  ADD COLUMN manually_added boolean NOT NULL DEFAULT false;

UPDATE public.chapter_characters
SET manually_added = true
WHERE NOT auto_detected AND NOT is_pov;

CREATE FUNCTION public.chapter_character_alias_pattern(p_aliases text[])
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
STRICT
SET search_path = ''
AS $$
DECLARE
  v_parts text[] := ARRAY[]::text[];
  a text;
  v_stem text;
BEGIN
  FOREACH a IN ARRAY p_aliases LOOP
    a := translate(lower(trim(a)), 'ё', 'е');
    CONTINUE WHEN a IS NULL OR char_length(a) < 2;
    IF char_length(a) >= 5 THEN
      v_stem := left(a, char_length(a) - 2);
      v_stem := regexp_replace(v_stem, '([.+*?^${}()|[\]\\])', '\\\1', 'g');
      v_parts := v_parts || (v_stem || '[а-яa-z]{0,4}');
    ELSE
      v_parts := v_parts || regexp_replace(a, '([.+*?^${}()|[\]\\])', '\\\1', 'g');
    END IF;
  END LOOP;

  IF cardinality(v_parts) = 0 THEN
    RETURN NULL;
  END IF;
  RETURN '(^|[^а-яa-z0-9_])(' || array_to_string(v_parts, '|') || ')([^а-яa-z0-9_]|$)';
END;
$$;

REVOKE ALL ON FUNCTION public.chapter_character_alias_pattern(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chapter_character_alias_pattern(text[]) TO authenticated;

-- The old autosave kept the POV row as-is on conflict. Recover mentions from the
-- current text before a narrator can be removed without another chapter save.
WITH pov_mentions AS (
  SELECT link.id, coalesce(
    translate(lower(regexp_replace(regexp_replace(chapter.content, '<[^>]*>', ' ', 'g'), '&[a-z0-9#]+;', ' ', 'g')), 'ё', 'е')
      ~ public.chapter_character_alias_pattern(array_prepend(character.name, character.aliases)), false
  ) AS found
  FROM public.chapter_characters AS link
  JOIN public.chapters AS chapter ON chapter.id = link.chapter_id
  JOIN public.characters AS character ON character.id = link.character_id
  WHERE link.is_pov
)
UPDATE public.chapter_characters AS link
SET auto_detected = pov_mentions.found
FROM pov_mentions
WHERE link.id = pov_mentions.id AND link.auto_detected IS DISTINCT FROM pov_mentions.found;

CREATE FUNCTION public.preserve_manual_chapter_character()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  -- Open tabs from older releases remove the whole row to clear one flag.
  -- Foreign-key cascades still delete the link with its chapter or character.
  IF current_user = 'authenticated' AND pg_trigger_depth() = 1 THEN
    UPDATE public.chapter_characters
    SET is_pov = false, auto_detected = OLD.is_pov AND OLD.auto_detected
    WHERE id = OLD.id;
    RETURN NULL;
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER preserve_manual_chapter_character
BEFORE DELETE ON public.chapter_characters
FOR EACH ROW WHEN (OLD.manually_added)
EXECUTE FUNCTION public.preserve_manual_chapter_character();

REVOKE ALL ON FUNCTION public.preserve_manual_chapter_character() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.change_chapter_character_links(
  p_chapter_ids uuid[], p_character_id uuid, p_link text, p_enabled boolean,
  p_replace boolean DEFAULT false, p_previous_pov_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_book_id uuid;
  v_chapter_ids uuid[];
BEGIN
  IF p_link IS NULL OR p_link NOT IN ('pov', 'manual') OR p_enabled IS NULL
     OR p_replace IS NULL
     OR ((p_replace OR p_previous_pov_id IS NOT NULL) AND (p_link <> 'pov' OR NOT p_enabled)) THEN
    RAISE EXCEPTION 'Invalid chapter character operation' USING ERRCODE = '22023';
  END IF;

  SELECT book_id INTO v_book_id
  FROM public.characters
  WHERE id = p_character_id AND user_id = v_user_id;

  -- Serialize changes to a chapter even when it has no character rows yet.
  SELECT array_agg(id) INTO v_chapter_ids
  FROM (
    SELECT id FROM public.chapters
    WHERE id = ANY(p_chapter_ids) AND book_id = v_book_id AND user_id = v_user_id
    ORDER BY id
    FOR NO KEY UPDATE
  ) AS owned;

  IF v_chapter_ids IS NULL OR EXISTS (
    SELECT 1 FROM unnest(p_chapter_ids) AS requested(id)
    WHERE id IS NULL OR NOT (id = ANY(v_chapter_ids))
  ) THEN
    RAISE EXCEPTION 'Chapter or character not accessible' USING ERRCODE = '42501';
  END IF;

  IF p_previous_pov_id IS NOT NULL AND (p_replace OR cardinality(v_chapter_ids) <> 1) THEN
    RAISE EXCEPTION 'A specific POV can only be changed in one chapter' USING ERRCODE = '22023';
  END IF;

  IF p_replace OR p_previous_pov_id IS NOT NULL THEN
    UPDATE public.chapter_characters SET is_pov = false
    WHERE chapter_id = ANY(v_chapter_ids)
      AND character_id <> p_character_id AND is_pov
      AND (p_replace OR character_id = p_previous_pov_id);
    IF p_previous_pov_id IS NOT NULL AND NOT FOUND AND NOT EXISTS (
      SELECT 1 FROM public.chapter_characters
      WHERE chapter_id = v_chapter_ids[1] AND character_id = p_character_id AND is_pov
    ) THEN
      RAISE EXCEPTION 'Рассказчик уже изменён. Выберите POV ещё раз.' USING ERRCODE = '40001';
    END IF;
  END IF;

  IF p_enabled AND p_link = 'pov' THEN
    INSERT INTO public.chapter_characters (chapter_id, character_id, book_id, user_id, is_pov)
    SELECT id, p_character_id, v_book_id, v_user_id, true FROM unnest(v_chapter_ids) AS chapter(id)
    ON CONFLICT (chapter_id, character_id) DO UPDATE SET is_pov = true;
  ELSIF p_enabled THEN
    INSERT INTO public.chapter_characters (chapter_id, character_id, book_id, user_id, manually_added)
    SELECT id, p_character_id, v_book_id, v_user_id, true FROM unnest(v_chapter_ids) AS chapter(id)
    ON CONFLICT (chapter_id, character_id) DO UPDATE SET manually_added = true;
  ELSE
    UPDATE public.chapter_characters
    SET is_pov = is_pov AND p_link <> 'pov',
        manually_added = manually_added AND p_link <> 'manual'
    WHERE chapter_id = ANY(v_chapter_ids) AND character_id = p_character_id;
  END IF;

  IF p_replace OR p_previous_pov_id IS NOT NULL OR NOT p_enabled THEN
    DELETE FROM public.chapter_characters
    WHERE chapter_id = ANY(v_chapter_ids) AND NOT (is_pov OR auto_detected OR manually_added);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.change_chapter_character_links(uuid[], uuid, text, boolean, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_chapter_character_links(uuid[], uuid, text, boolean, boolean, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_character_chapters(p_character_id uuid, p_book_id uuid, p_aliases text[])
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_user_id uuid;
  v_pattern text := public.chapter_character_alias_pattern(p_aliases);
  v_found_ids uuid[];
BEGIN
  SELECT user_id INTO v_user_id FROM characters
  WHERE id = p_character_id AND book_id = p_book_id;
  IF v_user_id IS NULL OR v_pattern IS NULL THEN
    RETURN;
  END IF;

  SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO v_found_ids
  FROM chapters
  WHERE book_id = p_book_id
    AND translate(lower(regexp_replace(regexp_replace(content, '<[^>]*>', ' ', 'g'), '&[a-z0-9#]+;', ' ', 'g')), 'ё', 'е') ~ v_pattern;

  INSERT INTO chapter_characters (book_id, user_id, chapter_id, character_id, auto_detected)
  SELECT p_book_id, v_user_id, unnest(v_found_ids), p_character_id, true
  ON CONFLICT (chapter_id, character_id) DO UPDATE SET auto_detected = true
  WHERE NOT chapter_characters.auto_detected;

  UPDATE chapter_characters SET auto_detected = false
  WHERE character_id = p_character_id AND book_id = p_book_id
    AND auto_detected AND NOT (chapter_id = ANY(v_found_ids));

  DELETE FROM chapter_characters
  WHERE character_id = p_character_id AND book_id = p_book_id
    AND NOT (is_pov OR auto_detected OR manually_added);
END;
$$;

REVOKE ALL ON FUNCTION public.sync_character_chapters(uuid, uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_character_chapters(uuid, uuid, text[]) TO authenticated;

-- Read-only marker for deploys using the public API key. This changes with
-- the migration as a unit and exposes no tables or user data.
CREATE FUNCTION public.chapter_character_links_ready()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$ SELECT true; $$;

REVOKE ALL ON FUNCTION public.chapter_character_links_ready() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chapter_character_links_ready() TO anon;

NOTIFY pgrst, 'reload schema';
