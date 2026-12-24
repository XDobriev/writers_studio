-- get_public_stats() отдавала любому без входа числа пользователей, книг и слов.
-- Сайт её не вызывает, поэтому право на вызов снято; сама функция остаётся.
REVOKE EXECUTE ON FUNCTION public.get_public_stats() FROM PUBLIC, anon, authenticated;
