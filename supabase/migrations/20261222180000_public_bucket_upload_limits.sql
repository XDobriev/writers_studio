-- Бакетам обложек и фонов карты — те же ограничения, что у остальных: только картинки и до 5 МБ
-- (через прокси avtorstudio.com/sb тело запроса и так не больше 5 МБ). Клиент загружает сюда
-- результат optimizeImage: WebP, а где браузер его не кодирует — JPEG или PNG.
-- Уже загруженные файлы не затрагиваются.
-- Не применять в проде без разрешения владельца. Проверка: supabase/tests/storage_bucket_limits.sql.
--
-- ROLLBACK: update storage.buckets set file_size_limit = null, allowed_mime_types = null
--           where id in ('book-covers', 'map-backgrounds');

update storage.buckets
   set file_size_limit = 5 * 1024 * 1024,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
 where id in ('book-covers', 'map-backgrounds');
