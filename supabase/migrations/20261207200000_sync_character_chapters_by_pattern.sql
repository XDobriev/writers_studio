-- B-13: персонажи находятся по частям имени.
-- Правила поиска живут только в клиенте (src/lib/characterMatching.ts); функция получает готовое
-- тело шаблона и добавляет границы слова. Регистр и «ё» заданы в самом шаблоне, поэтому текст
-- главы не приводится к нижнему регистру. Пустой шаблон снимает найденные связи.
-- Старая sync_character_chapters остаётся: ею пользуются вкладки с прежней версией приложения.
--
-- ROLLBACK: DROP FUNCTION public.sync_character_chapters_by_pattern(uuid, uuid, text);
--           (сначала вернуть прежнюю версию фронтенда).

CREATE FUNCTION public.sync_character_chapters_by_pattern(p_character_id uuid, p_book_id uuid, p_pattern text)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_user_id uuid;
  v_found_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  SELECT coalesce(auth.uid(), user_id) INTO v_user_id FROM characters
  WHERE id = p_character_id AND book_id = p_book_id AND private.can_edit_book(book_id);
  IF v_user_id IS NULL OR p_pattern IS NULL THEN
    RETURN;
  END IF;

  IF p_pattern <> '' THEN
    SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO v_found_ids
    FROM chapters
    WHERE book_id = p_book_id
      AND translate(regexp_replace(regexp_replace(content, '<[^>]*>', ' ', 'g'), '&[a-z0-9#]+;', ' ', 'g'), chr(160), ' ')
        ~ ('(^|[^а-яА-ЯёЁa-zA-Z0-9_])(' || p_pattern || ')($|[^а-яА-ЯёЁa-zA-Z0-9_])');
  END IF;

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

REVOKE ALL ON FUNCTION public.sync_character_chapters_by_pattern(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_character_chapters_by_pattern(uuid, uuid, text) TO authenticated;
