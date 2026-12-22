-- Каждый бакет принимает только картинки и ограничен по размеру.
BEGIN;

DO $$
DECLARE
  unbounded text;
BEGIN
  SELECT string_agg(id, ', ') INTO unbounded FROM storage.buckets
   WHERE file_size_limit IS NULL
      OR allowed_mime_types IS NULL
      OR EXISTS (
        SELECT 1 FROM unnest(allowed_mime_types) AS t
         WHERE t NOT IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif')
      );
  IF unbounded IS NOT NULL THEN
    RAISE EXCEPTION 'buckets without upload limits: %', unbounded;
  END IF;
END;
$$;

ROLLBACK;
