-- F-1: связи глав и персонажей под роль editor.
-- change_chapter_character_links и sync_character_chapters проверяли владельца по user_id строки
-- (user_id = auth.uid()), поэтому соавтор-редактор получал «не доступно» (POV, упоминания).
-- Доступ теперь определяет роль в книге (private.can_edit_book); строки, созданные редактором,
-- получают его user_id — так требует политика insert (user_id = auth.uid()).
-- Правила разбора алиасов не меняются (chapter_character_alias_pattern).
--
-- ROLLBACK: вернуть обе функции из 20261204211627_chapter_character_links.sql.

CREATE OR REPLACE FUNCTION public.change_chapter_character_links(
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
  WHERE id = p_character_id AND private.can_edit_book(book_id);

  -- Serialize changes to a chapter even when it has no character rows yet.
  SELECT array_agg(id) INTO v_chapter_ids
  FROM (
    SELECT id FROM public.chapters
    WHERE id = ANY(p_chapter_ids) AND book_id = v_book_id
    ORDER BY id
    FOR NO KEY UPDATE
  ) AS editable;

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
  SELECT coalesce(auth.uid(), user_id) INTO v_user_id FROM characters
  WHERE id = p_character_id AND book_id = p_book_id AND private.can_edit_book(book_id);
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
