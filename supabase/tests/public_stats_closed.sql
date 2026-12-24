-- Число пользователей, книг и слов не отдаётся ни анониму, ни вошедшему пользователю:
-- сайт эту функцию не вызывает. Проверка 20261224130000_close_public_stats.sql.
-- Запускать в изолированном окружении.
begin;

do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.get_public_stats()', 'execute') then
      raise exception 'get_public_stats() доступна роли %', r;
    end if;
  end loop;
end $$;

rollback;
