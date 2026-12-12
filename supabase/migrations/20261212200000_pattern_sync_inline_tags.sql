-- B-42: браузер и база по-разному превращали разметку в текст. Браузер (htmlToText в src/lib/htmlUtils.ts)
-- вставляет границу только на «<br>», закрытии абзаца, заголовка, пункта списка, цитаты и открытии
-- пункта, а остальные теги (<em>, <strong>, <span> с подсказкой орфографии) стирает без следа. База
-- ставила пробел на любой тег, поэтому «Ми<em>ра</em>» читалось как «Ми ра»: связь появлялась при
-- сохранении главы и снималась при правке персонажа. Теперь база режет теги так же, как браузер.
-- Остальное тело функции — как в 20261211120000.
--
-- ROLLBACK: заново выполнить определение функции из 20261211120000_character_pattern_quantifiers.sql.

CREATE OR REPLACE FUNCTION public.sync_character_chapters_by_pattern(p_character_id uuid, p_book_id uuid, p_pattern text)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_user_id uuid;
  v_found_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  IF length(p_pattern) > 100000
     OR p_pattern ~ '\\[^s.]'                          -- лишние экранирования, в том числе обратные ссылки
     OR p_pattern ~ '\(\?[=!<]'                        -- опережающие и ретроспективные проверки
     OR replace(p_pattern, '{0,4}', '') ~ '\{[0-9]'    -- другие счётные повторы
     OR replace(replace(replace(replace(p_pattern,     -- повторы, кроме тех, что строит клиент
          '[\s«»"()]+', ' '), '\.?', ' '), '\s*', ' '), '(?:', ' ') ~ '[*+?]'
  THEN
    RAISE EXCEPTION 'character_pattern_rejected' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(auth.uid(), user_id) INTO v_user_id FROM characters
  WHERE id = p_character_id AND book_id = p_book_id AND private.can_edit_book(book_id);
  IF v_user_id IS NULL OR p_pattern IS NULL THEN
    RETURN;
  END IF;

  IF p_pattern <> '' THEN
    SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO v_found_ids
    FROM chapters
    WHERE book_id = p_book_id
      AND translate(
        regexp_replace(
          regexp_replace(
            regexp_replace(content, '<br\s*/?>|</(p|div|h[1-6]|li|blockquote)>|<li(\s[^>]*)?>', ' ', 'gi'),
            '<[^>]*>', '', 'g'),
          '&[a-z0-9#]+;', ' ', 'g'),
        chr(160), ' ')
        ~ ('(^|[^[:alnum:]а-яА-ЯёЁ_])(' || p_pattern || ')($|[^[:alnum:]а-яА-ЯёЁ_])');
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
