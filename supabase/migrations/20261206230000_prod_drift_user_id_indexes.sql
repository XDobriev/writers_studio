-- Индексы по user_id, которые есть в проде, но не создаются ни одной миграцией (T-20).
-- Найдены сравнением дампа схемы прода с базой, собранной из миграций с нуля (2026-12-06).
-- На проде — no-op.
--
-- ROLLBACK: не требуется на проде; на чистой БД — drop index if exists для четырёх индексов ниже.

CREATE INDEX IF NOT EXISTS chapter_characters_user_id_idx      ON public.chapter_characters      USING btree (user_id);
CREATE INDEX IF NOT EXISTS chapter_versions_user_id_idx        ON public.chapter_versions        USING btree (user_id);
CREATE INDEX IF NOT EXISTS character_relations_user_id_idx     ON public.character_relations     USING btree (user_id);
CREATE INDEX IF NOT EXISTS character_relationships_user_id_idx ON public.character_relationships USING btree (user_id);
