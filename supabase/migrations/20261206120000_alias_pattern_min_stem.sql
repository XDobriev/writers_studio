-- Alias stem is at least 4 characters: "Мария" no longer matches "март".
-- Keep in sync with src/lib/characterMatching.ts (stemLength).
-- ROLLBACK: re-create the function from 20261204211627_chapter_character_links.sql.
CREATE OR REPLACE FUNCTION public.chapter_character_alias_pattern(p_aliases text[])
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
      v_stem := left(a, greatest(char_length(a) - 2, 4));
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
