-- Подготовка к 202607271_storage_upsert_missing_select_policy на чистой БД (T-20).
--
-- Там CREATE POLICY "character_avatars_select" без DROP, а в чистой цепочке эту политику
-- уже создала 0012_character_avatar — применение с нуля падает на «already exists».
-- В проде её на тот момент не было.
--
-- Удаляем её только если 202607271 ещё не применена (нет "Users read own covers"):
-- 202607271 сразу создаёт политику заново с тем же условием. На проде — no-op.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Users read own covers'
  ) THEN
    DROP POLICY IF EXISTS "character_avatars_select" ON storage.objects;
  END IF;
END $$;
